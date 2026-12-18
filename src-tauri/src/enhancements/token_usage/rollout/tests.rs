//! 使用独立日志目录验证真实读取路径，查询顺序和批次均不应改变归属。
use super::*;
use serde_json::json;

struct Logs(PathBuf);
impl Logs {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir_all(dir.join("sessions")).unwrap();
        Self(dir)
    }

    fn write(&self, thread: Uuid, base: Option<u64>, rows: Vec<Value>) -> u64 {
        self.write_from(thread, base, rows, 0)
    }

    fn write_from(&self, thread: Uuid, base: Option<u64>, rows: Vec<Value>, ordinal: u64) -> u64 {
        let mut meta = json!({"id":thread,"subagent_history_start_ordinal":ordinal});
        let name = if let Some(end) = base {
            meta["history_base"] = json!({"thread_id":thread,"end_byte_offset":end});
            format!("2026-01-02T00-00-00-{thread}_{}", Uuid::new_v4())
        } else {
            format!("2026-01-01T00-00-00-{thread}")
        };
        let mut data = format!("{}\n", json!({"type":"session_meta","payload":meta}));
        for row in rows {
            data.push_str(&format!("{row}\n"));
        }
        fs::write(self.0.join(format!("sessions/rollout-{name}.jsonl")), &data).unwrap();
        data.len() as u64
    }
}
impl Drop for Logs {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

fn start(id: Uuid, parent: Option<Uuid>) -> Value {
    json!({"type":"event_msg","payload":{"type":"task_started","turn_id":id,"turn_attribution":{"parent_turn_id":parent}}})
}
fn spawn(thread: Uuid, turn: Uuid, child: Uuid) -> Value {
    json!({"type":"event_msg","payload":{"type":"item_completed","thread_id":thread,"turn_id":turn,"item":{"type":"SubAgentActivity","kind":"started","agent_thread_id":child}}})
}
fn call(id: Uuid, n: u64) -> Value {
    json!({"type":"token_usage_record","payload":{"turn_id":id,"response_id":format!("resp-{id}-{n}"),"usage":{"input_tokens":n,"output_tokens":1,"cached_input_tokens":n/2}}})
}
fn counts(calls: &[RequestUsage]) -> Vec<u64> {
    let mut v: Vec<_> = calls.iter().map(|c| c.tokens.input_tokens).collect();
    v.sort();
    v
}

#[test]
fn reused_child_single_and_batch_match_even_without_interaction_event() {
    let logs = Logs::new();
    let [root, a, t, u, x, y] = std::array::from_fn(|_| Uuid::new_v4());
    logs.write(
        root,
        None,
        vec![
            start(t, None),
            spawn(root, t, a),
            call(t, 1),
            start(u, None),
            call(u, 2),
        ],
    );
    logs.write(
        a,
        None,
        vec![
            start(x, Some(t)),
            call(x, 10),
            start(y, Some(u)),
            call(y, 20),
            call(y, 20),
        ],
    );
    let mut db = Rollouts::new(logs.0.clone());
    for ids in [vec![u], vec![u, t], vec![t, u, u]] {
        let result = db.read(Some(root), &ids, true);
        assert_eq!(counts(&result.agent_calls[&u]), [20]);
        if ids.contains(&t) {
            assert_eq!(counts(&result.agent_calls[&t]), [10]);
        }
    }
    assert_eq!(
        counts(&db.context(root, true).unwrap().agent_calls),
        [10, 20]
    );
    assert!(db.read(Some(root), &[u], false).agent_calls.is_empty());
    assert!(db.context(root, false).unwrap().agent_calls.is_empty());
}

#[test]
fn nested_reuse_keeps_turns_without_local_calls() {
    let logs = Logs::new();
    let [root, a, b, c, t, u, x, y, m, n, q] = std::array::from_fn(|_| Uuid::new_v4());
    logs.write(
        root,
        None,
        vec![
            start(t, None),
            spawn(root, t, a),
            spawn(root, t, a),
            call(t, 1),
            start(u, None),
            call(u, 2),
        ],
    );
    logs.write(
        a,
        None,
        vec![
            start(x, Some(t)),
            spawn(a, x, b),
            start(y, Some(u)),
            call(y, 20),
        ],
    );
    logs.write(
        b,
        None,
        vec![
            start(m, Some(x)),
            call(m, 30),
            start(n, Some(y)),
            spawn(b, n, c),
        ],
    );
    logs.write(c, None, vec![start(q, Some(n)), call(q, 40), call(q, 40)]);
    let mut db = Rollouts::new(logs.0.clone());
    assert_eq!(
        counts(&db.read(Some(root), &[t], true).agent_calls[&t]),
        [30]
    );
    assert_eq!(
        counts(&db.read(Some(root), &[u], true).agent_calls[&u]),
        [20, 40]
    );
    assert_eq!(
        counts(&db.context(root, true).unwrap().agent_calls),
        [20, 30, 40]
    );
    assert_eq!(counts(&db.context(a, true).unwrap().agent_calls), [30, 40]);
    // 单独查看中间线程，第一轮没有自身请求，仍应显示下游的 30。
    assert_eq!(counts(&db.read(Some(a), &[x], true).agent_calls[&x]), [30]);
    let batch = db.read(Some(root), &[t, u], true);
    assert_eq!(counts(&batch.agent_calls[&t]), [30]);
    assert_eq!(counts(&batch.agent_calls[&u]), [20, 40]);
    assert!(batch.agent_threads[&u].contains(&c));
    assert!(!batch.agent_threads[&t].contains(&c));
}

#[test]
fn continuation_keeps_spawn_and_request_root() {
    let logs = Logs::new();
    let [root, a, t, u, x, y] = std::array::from_fn(|_| Uuid::new_v4());
    let end = logs.write(
        root,
        None,
        vec![start(t, None), spawn(root, t, a), call(t, 1)],
    );
    // 前段在续写边界之后还有废弃请求，恢复时不能把这些记录带回新分支。
    logs.write(
        root,
        None,
        vec![start(t, None), spawn(root, t, a), call(t, 1), call(t, 999)],
    );
    logs.write(root, Some(end), vec![start(u, None), call(u, 2)]);
    let mut late = call(y, 20);
    late["payload"]["root_turn_id"] = json!(u);
    logs.write(a, None, vec![start(x, Some(t)), call(x, 10), late]);
    let mut db = Rollouts::new(logs.0.clone());
    let batch = db.read(Some(root), &[t, u], true);
    assert_eq!(counts(&batch.calls[&t]), [1]);
    assert_eq!(counts(&batch.calls[&u]), [2]);
    assert_eq!(
        counts(&db.read(Some(root), &[u], true).agent_calls[&u]),
        [20]
    );
    assert_eq!(
        counts(&db.read(Some(root), &[t], true).agent_calls[&t]),
        [10]
    );
}

#[test]
fn inherited_requests_and_sibling_spawns_are_not_billed_again() {
    let logs = Logs::new();
    let [root, a, b, t, x, y] = std::array::from_fn(|_| Uuid::new_v4());
    logs.write(
        root,
        None,
        vec![
            start(t, None),
            call(t, 1),
            spawn(root, t, b),
            spawn(root, t, a),
        ],
    );
    logs.write(b, None, vec![start(y, Some(t)), call(y, 30)]);
    // 子线程复制了父级的请求和旧协议的创建事件。
    let inherited = json!({"type":"event_msg","payload":{"type":"collab_agent_spawn_end","turn_id":t,"new_agent_id":b}});
    logs.write_from(
        a,
        None,
        vec![
            start(t, None),
            call(t, 1),
            inherited,
            start(x, Some(t)),
            call(x, 20),
        ],
        4,
    );
    let mut db = Rollouts::new(logs.0.clone());
    assert_eq!(
        counts(&db.context(root, true).unwrap().agent_calls),
        [20, 30]
    );
    assert_eq!(
        counts(&db.read(Some(root), &[t], true).agent_calls[&t]),
        [20, 30]
    );
    assert!(db.context(a, true).unwrap().agent_calls.is_empty());
}

// 分叉引用的是续写段 ID，且字节边界指向解压后的日志。
#[test]
fn fork_reads_compressed_parent_segment_at_boundary() {
    let logs = Logs::new();
    let [parent, segment, fork, child, t, x] = std::array::from_fn(|_| Uuid::new_v4());
    let end = logs.write(parent, None, vec![]);
    let rows = [
        json!({"type":"session_meta","payload":{"id":parent,"history_base":{"thread_id":parent,"end_byte_offset":end}}}),
        start(t, None),
        call(t, 1),
        spawn(parent, t, child),
    ];
    let mut body = rows.iter().map(|r| format!("{r}\n")).collect::<String>();
    let limit = body.len();
    body.push_str(&format!("{}\n", call(t, 999)));
    let dir = logs.0.join("sessions");
    fs::write(
        dir.join(format!(
            "rollout-2026-01-02T00-00-00-{parent}_{segment}.jsonl.zst"
        )),
        zstd::encode_all(body.as_bytes(), 1).unwrap(),
    )
    .unwrap();
    let header = json!({"type":"session_meta","payload":{"id":fork,"history_base":{"thread_id":segment,"end_byte_offset":limit}}});
    fs::write(
        dir.join(format!("rollout-2026-01-03T00-00-00-{fork}.jsonl")),
        format!("{header}\n"),
    )
    .unwrap();
    logs.write(child, None, vec![start(x, Some(t)), call(x, 12)]);
    let mut db = Rollouts::new(logs.0.clone());
    let data = db.read(Some(fork), &[t], true);
    assert_eq!(counts(&data.calls[&t]), [1]);
    assert_eq!(counts(&data.agent_calls[&t]), [12]);
    assert!(db.context(fork, true).unwrap().agent_calls.is_empty());
}

#[test]
fn missing_segment_recovers_without_changing_tail() {
    let logs = Logs::new();
    let [root, child, t, x, u] = std::array::from_fn(|_| Uuid::new_v4());
    let end = logs.write(
        root,
        None,
        vec![start(t, None), spawn(root, t, child), call(t, 1)],
    );
    logs.write(root, Some(end), vec![start(u, None), call(u, 2)]);
    logs.write(child, None, vec![start(x, Some(t)), call(x, 30)]);
    let path = logs
        .0
        .join(format!("sessions/rollout-2026-01-01T00-00-00-{root}.jsonl"));
    let hidden = logs.0.join("hidden");
    fs::rename(&path, &hidden).unwrap();
    let mut db = Rollouts::new(logs.0.clone());
    assert!(db.context(root, true).unwrap().missing_agents);
    assert!(db
        .read(Some(root), &[t, u], true)
        .missing_agents
        .contains(&t));
    fs::rename(hidden, path).unwrap();
    db.indexed_at = None;
    assert_eq!(counts(&db.context(root, true).unwrap().agent_calls), [30]);
    assert_eq!(
        counts(&db.read(Some(root), &[t], true).agent_calls[&t]),
        [30]
    );
}

#[test]
fn sibling_parent_uses_valid_root_and_keeps_unassigned_requests_once() {
    let logs = Logs::new();
    let [root, a, b, t, u, x, y, z] = std::array::from_fn(|_| Uuid::new_v4());
    let mut interaction = spawn(root, u, b);
    interaction["payload"]["item"]["kind"] = json!("interacted");
    logs.write(
        root,
        None,
        vec![
            start(t, None),
            spawn(root, t, a),
            spawn(root, t, b),
            call(t, 1),
            start(u, None),
            interaction,
            call(u, 2),
        ],
    );
    logs.write(a, None, vec![start(x, Some(t)), call(x, 10)]);
    let mut request = call(y, 20);
    request["payload"]["root_turn_id"] = json!(t);
    logs.write(
        b,
        None,
        vec![
            start(y, Some(x)),
            request,
            start(z, None),
            call(z, 30),
            call(z, 30),
        ],
    );
    let mut db = Rollouts::new(logs.0.clone());
    let data = db.read(Some(root), &[t, u], true);
    assert_eq!(counts(&data.agent_calls[&t]), [10, 20]);
    assert!(!data.agent_calls.contains_key(&u));
    assert!(data.missing_agents.contains(&u));
    assert_eq!(db.context(root, true).unwrap().unassigned, 1);
    assert_eq!(
        counts(&db.context(root, true).unwrap().agent_calls),
        [10, 20, 30]
    );
}

#[test]
fn missing_child_remains_subscribed() {
    let logs = Logs::new();
    let [root, a, t] = std::array::from_fn(|_| Uuid::new_v4());
    logs.write(
        root,
        None,
        vec![start(t, None), spawn(root, t, a), call(t, 1)],
    );
    let mut db = Rollouts::new(logs.0.clone());
    assert!(db.read(Some(root), &[t], true).agent_threads[&t].contains(&a));
    assert!(db.context(root, true).unwrap().agent_threads.contains(&a));
    let x = Uuid::new_v4();
    logs.write(a, None, vec![start(x, Some(t)), call(x, 7)]);
    db.indexed_at = None;
    let loaded = db.read(Some(root), &[t], true);
    assert_eq!(counts(&loaded.agent_calls[&t]), [7]);
    assert!(loaded.missing_agents.is_empty());
}

#[test]
fn large_tree_reuses_turn_index_and_only_reloads_changed_child() {
    let logs = Logs::new();
    let [root, t, u] = std::array::from_fn(|_| Uuid::new_v4());
    let mut rows = vec![start(t, None), call(t, 1), start(u, None), call(u, 2)];
    let mut children = Vec::new();
    // 超过通用日志缓存的 40 项上限。
    for i in 0..48 {
        let child = Uuid::new_v4();
        let x = Uuid::new_v4();
        let owner = if i % 2 == 0 { t } else { u };
        rows.push(spawn(root, owner, child));
        logs.write(child, None, vec![start(x, Some(owner)), call(x, 10)]);
        children.push((child, x));
    }
    logs.write(root, None, rows);
    let mut db = Rollouts::new(logs.0.clone());
    assert_eq!(db.read(Some(root), &[t], true).agent_calls[&t].len(), 24);
    assert_eq!(db.read(Some(root), &[u], true).agent_calls[&u].len(), 24);
    assert_eq!(db.agents.loads, 48);
    let (child, x) = children[0];
    logs.write(
        child,
        None,
        vec![start(x, Some(t)), call(x, 10), call(x, 20)],
    );
    assert_eq!(db.context(root, true).unwrap().agent_calls.len(), 49);
    assert_eq!(db.agents.loads, 49);
    assert_eq!(db.read(Some(root), &[t], true).agent_calls[&t].len(), 25);
    assert_eq!(db.agents.loads, 49);
}
