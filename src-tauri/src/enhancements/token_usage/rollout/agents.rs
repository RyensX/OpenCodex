//! 从线程活动和轮次归属记录恢复调用关系，保留每次请求原有的计价信息。
use super::{
    fs, turn_id, HashMap, HashSet, PathBuf, RequestUsage, Rollouts, SystemTime, Uuid, Value,
};

#[derive(Clone, Default, PartialEq)]
pub(crate) struct AgentLinks {
    pub(super) thread: Option<Uuid>,
    children: HashMap<Uuid, HashSet<Uuid>>,
    parents: HashMap<Uuid, Uuid>,
    roots: HashMap<Uuid, Uuid>,
    pub(super) turns: HashSet<Uuid>,
}

impl AgentLinks {
    pub(super) fn record(&mut self, payload: &Value, active: Option<Uuid>) {
        let item = &payload["item"];
        let child = match payload["type"].as_str() {
            Some("collab_agent_spawn_end") => &payload["new_agent_id"],
            Some("item_completed") if item["type"] == "SubAgentActivity" => {
                // 子线程会继承上游历史，也可能向父线程发送消息。
                if payload["thread_id"]
                    .as_str()
                    .and_then(|id| Uuid::parse_str(id).ok())
                    != self.thread
                    || !matches!(item["kind"].as_str(), Some("started" | "interacted"))
                {
                    return;
                }
                &item["agent_thread_id"]
            }
            _ => return,
        };
        if let (Some(turn), Some(child)) = (
            turn_id(payload).or(active),
            child.as_str().and_then(|id| Uuid::parse_str(id).ok()),
        ) {
            // interacted 也会指向父级或同级，只有创建事件能建立子线程关系。
            if item["kind"] == "interacted" && !self.children.contains_key(&child) {
                return;
            }
            self.turns.insert(turn);
            self.children.entry(child).or_default().insert(turn);
        }
    }

    pub(super) fn record_parent(&mut self, payload: &Value) {
        let Some(turn) = turn_id(payload) else { return };
        self.turns.insert(turn);
        let attribution = &payload["turn_attribution"];
        if let Some(parent) = attribution["parent_turn_id"]
            .as_str()
            .and_then(|v| Uuid::parse_str(v).ok())
        {
            self.parents.insert(turn, parent);
        }
        if let Some(root) = payload["root_turn_id"]
            .as_str()
            .or_else(|| attribution["root_turn_id"].as_str())
            .and_then(|v| Uuid::parse_str(v).ok())
        {
            self.roots.insert(turn, root);
        }
    }
}

#[derive(Default)]
pub(super) struct AgentUsage {
    pub(super) unassigned: Vec<RequestUsage>,
    pub(super) calls: HashMap<Uuid, Vec<RequestUsage>>,
    pub(super) threads: HashMap<Uuid, HashSet<Uuid>>,
    pub(super) running: HashSet<Uuid>,
    pub(super) missing: HashSet<Uuid>,
}

// 仅保留最近查询的线程树。缓存已去重的请求，不保留工具事件或完整日志。
#[derive(PartialEq)]
struct Version(PathBuf, u64, SystemTime);

struct Node {
    version: Version,
    links: AgentLinks,
    calls: HashMap<Uuid, Vec<RequestUsage>>,
    active: Option<Uuid>,
    incomplete: bool,
}

#[derive(Default)]
pub(super) struct AgentCache {
    source: AgentLinks,
    nodes: HashMap<Uuid, Node>,
    by_turn: HashMap<Uuid, Vec<(Uuid, Uuid)>>,
    unassigned: Vec<(Uuid, Uuid)>,
    threads: HashMap<Uuid, HashSet<Uuid>>,
    running: HashSet<Uuid>,
    missing: HashSet<Uuid>,
    ambiguous: HashSet<Uuid>,
    incomplete: bool,
    #[cfg(test)]
    pub(super) loads: usize,
}

impl AgentCache {
    fn select(&self, turns: Option<&HashSet<Uuid>>) -> AgentUsage {
        let mut result = AgentUsage::default();
        let calls =
            |&(thread, turn): &(Uuid, Uuid)| self.nodes[&thread].calls[&turn].iter().cloned();
        let mut select = |id: &Uuid| {
            if let Some(rows) = self.by_turn.get(id) {
                result
                    .calls
                    .insert(*id, rows.iter().flat_map(calls).collect());
            }
            if let Some(threads) = self.threads.get(id) {
                result.threads.insert(*id, threads.clone());
            }
            if self.running.contains(id) {
                result.running.insert(*id);
            }
            if self.missing.contains(id) || (turns.is_some() && self.ambiguous.contains(id)) {
                result.missing.insert(*id);
            }
        };
        if let Some(ids) = turns {
            ids.iter().for_each(select);
        } else {
            self.threads.keys().for_each(&mut select);
            result.unassigned = self.unassigned.iter().flat_map(calls).collect();
        }
        result
    }
}

impl Rollouts {
    fn agent_version(&self, id: Uuid) -> Option<Version> {
        let file = self.latest_file(id)?;
        let meta = fs::metadata(&file.path).ok()?;
        Some(Version(
            file.path.clone(),
            meta.len(),
            meta.modified().ok()?,
        ))
    }

    pub(super) fn agent_calls(
        &mut self,
        links: AgentLinks,
        turns: Option<&HashSet<Uuid>>,
    ) -> AgentUsage {
        if links.children.is_empty() || turns.is_some_and(HashSet::is_empty) {
            return AgentUsage::default();
        }
        // 复用轮次索引前只核对文件版本，避免漏掉没有发出通知的跨轮复用。
        if self.agents.source == links
            && !self.agents.incomplete
            && self
                .agents
                .nodes
                .iter()
                .all(|(&id, node)| self.agent_version(id).as_ref() == Some(&node.version))
        {
            return self.agents.select(turns);
        }
        let mut old = std::mem::take(&mut self.agents);
        let mut index = AgentCache {
            source: links.clone(),
            ..Default::default()
        };
        #[cfg(test)]
        {
            index.loads = old.loads;
        }
        let mut visited: HashSet<_> = links.thread.into_iter().collect();
        let root_turns = &index.source.turns;
        let mut pending = vec![(links, None::<HashMap<Uuid, Uuid>>)];
        while let Some((links, owners)) = pending.pop() {
            for (child, related) in links.children {
                if !visited.insert(child) {
                    continue;
                }
                let owner_for = |id: &Uuid| match &owners {
                    Some(map) => map.get(id).copied(),
                    None => root_turns.contains(id).then_some(*id),
                };
                let mut roots: HashSet<_> = related.iter().filter_map(owner_for).collect();
                // 日志尚未落盘时也要订阅完成通知。
                for &root in &roots {
                    index.threads.entry(root).or_default().insert(child);
                }
                let node = self.agent_version(child).and_then(|version| {
                    if let Some(node) = old
                        .nodes
                        .remove(&child)
                        .filter(|node| !node.incomplete && node.version == version)
                    {
                        return Some(node);
                    }
                    let file = self.latest_file(child)?.clone();
                    let history = self.usage_history(&file, None, true)?;
                    #[cfg(test)]
                    {
                        index.loads += 1;
                    }
                    Some(Node {
                        version,
                        links: history.links.clone(),
                        active: history.active,
                        incomplete: history.incomplete,
                        calls: history
                            .turns
                            .iter()
                            .map(|(&id, t)| (id, t.usage().to_vec()))
                            .collect(),
                    })
                });
                let Some(node) = node else {
                    index.incomplete = true;
                    index.missing.extend(roots);
                    continue;
                };
                let mut next = HashMap::new();
                let single = related.iter().next().filter(|_| related.len() == 1);
                let incomplete = node.incomplete
                    || (node.calls.is_empty()
                        && node.active.is_none()
                        && node.links.children.is_empty());
                // 中间节点可能只有启动事件。优先采用已验证的根轮次，再沿父轮次向上查找。
                for id in node.links.turns.iter().chain(node.calls.keys()) {
                    let parent = node.links.parents.get(id);
                    let root = node.links.roots.get(id).filter(|r| root_turns.contains(r));
                    let owner = root
                        .copied()
                        .or_else(|| parent.or(single).and_then(owner_for));
                    if let Some(owner) = owner {
                        next.insert(*id, owner);
                        roots.insert(owner);
                    }
                }
                index.incomplete |= incomplete;
                for &root in &roots {
                    index.threads.entry(root).or_default().insert(child);
                    if incomplete {
                        index.missing.insert(root);
                    }
                }
                if let Some(&owner) = node.active.and_then(|id| next.get(&id)) {
                    index.running.insert(owner);
                }
                // 每个线程和轮次只登记一次；缺少归属的请求只进入会话总计。
                for &id in node.calls.keys() {
                    if let Some(&owner) = next.get(&id) {
                        index.by_turn.entry(owner).or_default().push((child, id));
                    } else {
                        index.unassigned.push((child, id));
                        index.ambiguous.extend(&roots);
                    }
                }
                pending.push((node.links.clone(), Some(next)));
                index.nodes.insert(child, node);
            }
        }
        self.agents = index;
        self.agents.select(turns)
    }
}
