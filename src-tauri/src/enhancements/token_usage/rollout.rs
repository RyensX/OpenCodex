//! 按实例读取 Codex 的会话日志，缓存解析后的数字及文件版本。
mod agents;
use super::context::{ContextHistory, ContextSummary};
pub(super) use agents::AgentLinks;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime},
};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
use uuid::Uuid;

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Serialize)]
struct Tokens {
    input_tokens: u64,
    output_tokens: u64,
    #[serde(default)]
    cached_input_tokens: u64,
    #[serde(default)]
    cache_write_input_tokens: u64,
}

impl Tokens {
    fn delta(self, before: Self) -> Option<Self> {
        Some(Self {
            input_tokens: self.input_tokens.checked_sub(before.input_tokens)?,
            output_tokens: self.output_tokens.checked_sub(before.output_tokens)?,
            cached_input_tokens: self
                .cached_input_tokens
                .checked_sub(before.cached_input_tokens)?,
            cache_write_input_tokens: self
                .cache_write_input_tokens
                .checked_sub(before.cache_write_input_tokens)?,
        })
    }
}

#[derive(Clone, Serialize)]
pub(super) struct RequestUsage {
    provider: Option<String>,
    model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    effort: Option<String>,
    service_tier: Option<String>,
    #[serde(flatten)]
    tokens: Tokens,
}

#[derive(Default)]
struct Turn {
    requests: Vec<RequestUsage>,
    legacy: Vec<RequestUsage>,
}

impl Turn {
    fn usage(&self) -> &[RequestUsage] {
        // 新日志同时写两种记录，以带请求模型和轮次的原始记录为准。
        if self.requests.is_empty() {
            &self.legacy
        } else {
            &self.requests
        }
    }
}

#[derive(Default, Serialize)]
pub(super) struct UsageReadings {
    #[serde(rename = "agentCalls", skip_serializing_if = "HashMap::is_empty")]
    agent_calls: HashMap<Uuid, Vec<RequestUsage>>,
    #[serde(rename = "agentThreads", skip_serializing_if = "HashMap::is_empty")]
    agent_threads: HashMap<Uuid, HashSet<Uuid>>,
    #[serde(rename = "runningAgents", skip_serializing_if = "HashSet::is_empty")]
    running_agents: HashSet<Uuid>,
    #[serde(rename = "missingAgents", skip_serializing_if = "HashSet::is_empty")]
    missing_agents: HashSet<Uuid>,
    // 保留按轮次索引的调用数组，额外返回有完整计时的轮次耗时。
    #[serde(flatten)]
    calls: HashMap<Uuid, Vec<RequestUsage>>,
    #[serde(
        rename = "durationsMsWithoutTools",
        skip_serializing_if = "HashMap::is_empty"
    )]
    durations_ms_without_tools: HashMap<Uuid, u64>,
}

#[derive(Deserialize)]
struct LoggedTool<'a> {
    timestamp: &'a str,
    #[serde(borrow)]
    payload: ToolCall<'a>,
}

#[derive(Deserialize)]
struct ToolCall<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    call_id: Option<&'a str>,
}

fn timestamp_ms(timestamp: &str) -> Option<i64> {
    let timestamp = OffsetDateTime::parse(timestamp, &Rfc3339).ok()?;
    Some(timestamp.unix_timestamp() * 1000 + i64::from(timestamp.millisecond()))
}

struct TurnTiming {
    id: Uuid,
    started_at: Option<i64>,
    pending_tools: HashMap<String, i64>,
    tool_intervals: Vec<(i64, i64)>,
    paired: bool,
}

impl TurnTiming {
    fn new(id: Uuid, row: &Value) -> Self {
        Self {
            id,
            started_at: row["timestamp"].as_str().and_then(timestamp_ms),
            pending_tools: HashMap::new(),
            tool_intervals: Vec::new(),
            paired: true,
        }
    }

    fn record_tool(&mut self, call: ToolCall<'_>, timestamp: Option<&str>) {
        let started = match call.kind {
            "function_call" | "custom_tool_call" | "local_shell_call" | "tool_search_call"
            | "computer_call" => true,
            "function_call_output"
            | "custom_tool_call_output"
            | "local_shell_call_output"
            | "tool_search_output"
            | "computer_call_output" => false,
            "web_search_call" | "image_generation_call" => {
                // 旧日志的内置工具条目只有完成结果，无法从轮次耗时中确定执行区间。
                self.paired = false;
                return;
            }
            _ => return,
        };
        let Some((id, at)) = call.call_id.zip(timestamp.and_then(timestamp_ms)) else {
            self.paired = false;
            return;
        };
        if started {
            self.pending_tools.entry(id.to_owned()).or_insert(at);
        } else if let Some(start) = self.pending_tools.remove(id).filter(|start| *start <= at) {
            self.tool_intervals.push((start, at));
        } else {
            self.paired = false;
        }
    }

    fn duration_without_tools(mut self, row: &Value) -> Option<u64> {
        if !self.paired || !self.pending_tools.is_empty() {
            return None;
        }
        let duration = row["payload"]["duration_ms"].as_u64().or_else(|| {
            let elapsed = timestamp_ms(row["timestamp"].as_str()?)? - self.started_at?;
            u64::try_from(elapsed).ok()
        })?;

        // 并行工具的等待时段可能重叠，只累计尚未覆盖的部分。
        self.tool_intervals.sort_unstable();
        let mut covered_until = i64::MIN;
        let mut waiting = 0;
        for (start, end) in self.tool_intervals {
            if end > covered_until {
                waiting += (end - start.max(covered_until)) as u64;
                covered_until = end;
            }
        }
        duration
            .checked_sub(waiting)
            .filter(|remaining| *remaining > 0)
    }
}

#[derive(Clone, Copy, Deserialize)]
struct HistoryBase {
    thread_id: Uuid,
    end_byte_offset: u64,
}

#[derive(Default)]
pub(super) struct History {
    pub(super) links: AgentLinks,
    pub(super) usage_start: u64,
    turns: HashMap<Uuid, Turn>,
    durations_ms_without_tools: HashMap<Uuid, u64>,
    completed_turns: HashSet<Uuid>,
    efforts: HashMap<Uuid, String>,
    base: Option<HistoryBase>,
    fork_base: Option<HistoryBase>,
    pub(super) incomplete: bool,
    active: Option<Uuid>,
    recent: Option<Uuid>,
    baseline: Option<Tokens>,
    window: Option<(u64, u64)>,
    timing: Option<TurnTiming>,
    model: Option<String>,
    provider: Option<String>,
    service_tier: Option<String>,
    responses: HashSet<String>,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct GenerationUsage {
    output_tokens: u64,
    duration_ms: u64,
    turns: usize,
    timed_turns: usize,
}

fn turn_id(payload: &Value) -> Option<Uuid> {
    payload["turn_id"]
        .as_str()
        .or_else(|| payload["turnId"].as_str())
        .and_then(|id| Uuid::parse_str(id).ok())
}

fn service_tier(value: &Value) -> Option<&str> {
    value["service_tier"]
        .as_str()
        .or_else(|| value["serviceTier"].as_str())
}

impl History {
    fn active_timing(&mut self) -> Option<&mut TurnTiming> {
        self.timing
            .as_mut()
            .filter(|timing| Some(timing.id) == self.active)
    }

    // 回复用量和会话平均速度共用同一份轮次用量及工具配对。
    pub(super) fn record(&mut self, row: &Value) {
        let payload = &row["payload"];
        match row["type"].as_str() {
            Some("session_meta") => {
                self.usage_start = payload["subagent_history_start_ordinal"]
                    .as_u64()
                    .unwrap_or_default();
                self.links.thread = payload["id"]
                    .as_str()
                    .and_then(|id| Uuid::parse_str(id).ok());
                self.provider = payload["model_provider"].as_str().map(str::to_owned);
                self.base = serde_json::from_value(payload["history_base"].clone()).ok();
            }
            Some("turn_context") => {
                // 推理强度属于轮次上下文，不能沿用上一轮的设置。
                if let (Some(id), Some(effort)) = (turn_id(payload), payload["effort"].as_str()) {
                    self.efforts.insert(id, effort.to_owned());
                }
                if let Some(tier) = service_tier(payload) {
                    self.service_tier = Some(tier.to_owned());
                }
                self.active = turn_id(payload).or(self.active);
                self.recent = self.active.or(self.recent);
                if let Some(model) = payload["model"].as_str() {
                    self.model = Some(model.to_owned());
                }
            }
            Some("response_item") => {
                if let Some(timing) = self.active_timing() {
                    timing.record_tool(
                        ToolCall {
                            kind: payload["type"].as_str().unwrap_or_default(),
                            call_id: payload["call_id"].as_str(),
                        },
                        row["timestamp"].as_str(),
                    );
                }
            }
            Some("token_usage_record") => {
                // 子线程继承的其他线程请求不属于本线程。
                if let (Some(thread), Some(owner)) =
                    (self.links.thread, payload["thread_id"].as_str())
                {
                    if Uuid::parse_str(owner).is_ok_and(|id| id != thread) {
                        return;
                    }
                }
                self.links.record_parent(payload);
                let id = turn_id(payload);
                let tokens = serde_json::from_value::<Tokens>(payload["usage"].clone()).ok();
                let response = payload["response_id"].as_str();
                if let (Some(id), Some(tokens)) = (id, tokens) {
                    if response.is_none_or(|key| self.responses.insert(key.to_owned())) {
                        self.turns
                            .entry(id)
                            .or_default()
                            .requests
                            .push(RequestUsage {
                                provider: self.provider.clone(),
                                // 单次响应的实际档位优先于会话设置。
                                service_tier: service_tier(payload)
                                    .or_else(|| service_tier(&payload["usage"]))
                                    .map(str::to_owned)
                                    .or_else(|| self.service_tier.clone()),
                                model: payload["model"]
                                    .as_str()
                                    .map(str::to_owned)
                                    .or_else(|| self.model.clone()),
                                // 优先使用本次调用的记录，缺失时读取同一轮的上下文。
                                effort: payload["effort"]
                                    .as_str()
                                    .map(str::to_owned)
                                    .or_else(|| self.efforts.get(&id).cloned()),
                                tokens,
                            });
                    }
                }
            }
            Some("event_msg") => match payload["type"].as_str() {
                Some("item_completed" | "collab_agent_spawn_end") => {
                    self.links.record(payload, self.active)
                }
                Some("thread_settings_applied") => {
                    // 设置可能在轮次之间生效，按日志顺序只影响后续请求。
                    self.service_tier =
                        service_tier(&payload["thread_settings"]).map(str::to_owned);
                }
                Some("task_started" | "turn_started") => {
                    self.active = turn_id(payload);
                    self.links.record_parent(payload);
                    self.recent = self.active.or(self.recent);
                    self.timing = self.active.map(|id| TurnTiming::new(id, row));
                }
                Some("task_complete" | "turn_completed" | "turn_aborted") => {
                    let completed = turn_id(payload).or(self.active);
                    self.recent = completed.or(self.recent);
                    self.active = None;
                    let timing = self.timing.take();
                    if let Some(id) = completed.filter(|_| payload["type"] != "turn_aborted") {
                        self.completed_turns.insert(id);
                        if let Some(duration) = timing
                            .filter(|timing| timing.id == id)
                            .and_then(|timing| timing.duration_without_tools(row))
                        {
                            self.durations_ms_without_tools.insert(id, duration);
                        }
                    }
                }
                Some("model_reroute") => {
                    if let Some(model) = payload["to_model"].as_str() {
                        self.model = Some(model.to_owned());
                    }
                }
                Some("token_count") => {
                    let info = &payload["info"];
                    // 与原生输入框一致，使用最后一次请求的总量，避免累加重复上下文。
                    if let (Some(used), Some(limit @ 1..)) = (
                        info["last_token_usage"]["total_tokens"].as_u64(),
                        info["model_context_window"].as_u64(),
                    ) {
                        self.window = Some((used.min(limit), limit));
                    }
                    let total =
                        serde_json::from_value::<Tokens>(info["total_token_usage"].clone()).ok();
                    let last =
                        || serde_json::from_value::<Tokens>(info["last_token_usage"].clone()).ok();
                    // 旧版累计值之差才是本次调用；相同累计值可能随限额通知重复上报。
                    let delta = match (total, self.baseline) {
                        (Some(total), Some(before)) => total.delta(before).or_else(last),
                        _ => last(),
                    };
                    self.baseline = total.or(self.baseline);
                    if let (Some(id), Some(tokens)) =
                        (turn_id(payload).or(self.active).or(self.recent), delta)
                    {
                        if tokens != Tokens::default() {
                            self.links.turns.insert(id);
                            self.turns.entry(id).or_default().legacy.push(RequestUsage {
                                provider: self.provider.clone(),
                                service_tier: service_tier(&info["last_token_usage"])
                                    .or_else(|| service_tier(info))
                                    .or_else(|| service_tier(payload))
                                    .map(str::to_owned)
                                    .or_else(|| self.service_tier.clone()),
                                model: self.model.clone(),
                                effort: self.efforts.get(&id).cloned(),
                                tokens,
                            });
                        }
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }

    // 每轮只取一种日志来源，避免同一请求在新旧记录中重复计费。
    pub(super) fn session_calls(&self) -> Vec<RequestUsage> {
        self.turns.values().flat_map(Turn::usage).cloned().collect()
    }

    pub(super) fn session_input(&self) -> Option<(u64, u64)> {
        // 与实时通知共用会话累计值，缺少累计值的日志按轮汇总已去重的请求。
        if let Some(total) = self.baseline {
            return Some((total.input_tokens, total.cached_input_tokens));
        }
        self.turns
            .values()
            .flat_map(Turn::usage)
            .map(|r| (r.tokens.input_tokens, r.tokens.cached_input_tokens))
            .reduce(|(input, cached), (i, c)| (input + i, cached + c))
    }

    pub(super) fn generation(&self) -> Option<GenerationUsage> {
        let mut generation = GenerationUsage::default();
        for id in &self.completed_turns {
            let Some(turn) = self.turns.get(id) else {
                continue;
            };
            generation.turns += 1;
            // 缺计时时，整轮的耗时和输出量一起跳过，避免把比例算高。
            if let Some(duration) = self.durations_ms_without_tools.get(id) {
                generation.timed_turns += 1;
                generation.duration_ms += duration;
                generation.output_tokens += turn
                    .usage()
                    .iter()
                    .map(|request| request.tokens.output_tokens)
                    .sum::<u64>();
            }
        }
        (generation.turns > 0).then_some(generation)
    }
}

fn read_history(path: &Path, end: u64) -> std::io::Result<History> {
    let mut history = History::default();
    let mut reader = BufReader::new(File::open(path)?.take(end));
    let mut line = Vec::new();
    let mut ordinal = 0;
    while reader.read_until(b'\n', &mut line)? > 0 {
        // 继承的历史用于还原窗口，不再次计入本线程的请求与任务关系。
        let inherited = ordinal < history.usage_start;
        ordinal += 1;
        if inherited {
            line.clear();
            continue;
        }
        let head = &line[..line.len().min(512)];
        let has = |marker: &[u8]| head.windows(marker.len()).any(|window| window == marker);
        if has(b"\"response_item\"") {
            if let Some(timing) = history.active_timing().filter(|_| {
                [
                    b"\"function_call".as_slice(),
                    b"\"custom_tool_call",
                    b"\"local_shell_call",
                    b"\"tool_search_",
                    b"\"computer_call",
                    b"\"web_search_call\"",
                    b"\"image_generation_call\"",
                ]
                .into_iter()
                .any(&has)
            }) {
                // 只读取配对所需字段，工具的参数和输出可以直接跳过。
                match serde_json::from_slice::<LoggedTool<'_>>(&line) {
                    Ok(tool) => timing.record_tool(tool.payload, Some(tool.timestamp)),
                    Err(_) => timing.paired = false,
                }
            }
        } else if [
            b"\"session_meta\"".as_slice(),
            b"\"turn_context\"",
            b"\"thread_settings_applied\"",
            b"\"SubAgentActivity\"",
            b"\"collab_agent_spawn_end\"",
            b"\"token_usage_record\"",
            b"\"token_count\"",
            b"\"task_started\"",
            b"\"task_complete\"",
            b"\"turn_started\"",
            b"\"turn_completed\"",
            b"\"turn_aborted\"",
            b"\"model_reroute\"",
        ]
        .into_iter()
        .any(has)
        {
            if let Ok(row) = serde_json::from_slice::<Value>(&line) {
                history.record(&row);
            }
        }
        line.clear();
    }
    Ok(history)
}

#[derive(Clone)]
struct RolloutFile {
    thread_id: Uuid,
    segment_id: Uuid,
    compressed: bool,
    path: PathBuf,
    modified: SystemTime,
}

fn index_files(dir: &Path, output: &mut Vec<RolloutFile>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() {
            index_files(&path, output);
        } else if kind.is_file() {
            let name = entry.file_name();
            let Some(name) = name.to_str().and_then(|name| name.strip_prefix("rollout-")) else {
                continue;
            };
            let compressed = name.ends_with(".jsonl.zst");
            let Some(stem) = name
                .strip_suffix(".jsonl.zst")
                .or_else(|| name.strip_suffix(".jsonl"))
            else {
                continue;
            };
            let Some(thread_id) = stem.get(20..56).and_then(|id| Uuid::parse_str(id).ok()) else {
                continue;
            };
            // 两个 UUID 分别指向会话和续写段。初始段以会话 ID 标识。
            let segment_id = stem
                .get(56..)
                .and_then(|suffix| suffix.strip_prefix('_'))
                .and_then(|id| Uuid::parse_str(id).ok())
                .unwrap_or(thread_id);
            let modified = entry
                .metadata()
                .and_then(|meta| meta.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            output.push(RolloutFile {
                thread_id,
                segment_id,
                compressed,
                path,
                modified,
            });
        }
    }
}

struct Parsed {
    history: History,
    length: u64,
    modified: SystemTime,
    used: Instant,
}

fn read_context_file(
    files: &[RolloutFile],
    file: &RolloutFile,
    end: Option<u64>,
    visited: &mut HashSet<PathBuf>,
) -> std::io::Result<ContextHistory> {
    visited.insert(file.path.clone());
    let source = File::open(&file.path)?;
    let source: Box<dyn Read> = if file.compressed {
        Box::new(zstd::stream::read::Decoder::new(source)?)
    } else {
        Box::new(source)
    };
    // 日志引用使用解压后的字节偏移，截取必须发生在解压之后。
    let mut reader = BufReader::new(source.take(end.unwrap_or(u64::MAX)));
    let mut line = Vec::new();
    reader.read_until(b'\n', &mut line)?;
    let first: Value = serde_json::from_slice(&line).unwrap_or_default();
    let base: Option<HistoryBase> =
        serde_json::from_value(first["payload"]["history_base"].clone()).ok();
    let mut history = ContextHistory::default();
    // 续写段和分叉日志只记录新增内容，从引用的字节边界恢复已有窗口。
    if let Some(base) = base {
        let previous = files
            .iter()
            .filter(|candidate| {
                candidate.segment_id == base.thread_id && !visited.contains(&candidate.path)
            })
            .cloned()
            .collect::<Vec<_>>();
        let mut restored = false;
        for parent in previous {
            if let Ok(previous) =
                read_context_file(files, &parent, Some(base.end_byte_offset), visited)
            {
                history = previous;
                if parent.thread_id != file.thread_id {
                    // 分叉继承窗口，旧回复需按原段边界单独查找，不能并入新会话费用。
                    let incomplete = history.usage.incomplete;
                    history.begin_fork();
                    history.usage.incomplete = incomplete;
                    history.usage.fork_base = Some(base);
                }
                restored = true;
                break;
            }
        }
        if !restored {
            history.usage.incomplete = true;
        }
    }
    history.record(&first, 0);
    // 续写前段已按解压后的偏移读入，后续仅需回溯真正的分叉边界。
    history.usage.base = None;
    history.read(&mut reader)?;
    if end.is_some() && reader.get_ref().limit() != 0 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::UnexpectedEof,
            crate::error::Error::message("enhancements.contextDetails.history.segmentTruncated"),
        ));
    }
    Ok(history)
}

struct ContextSnapshot {
    path: PathBuf,
    length: u64,
    modified: SystemTime,
    summary: ContextSummary,
}

pub(super) struct Rollouts {
    home: PathBuf,
    index: Vec<RolloutFile>,
    latest: HashMap<Uuid, usize>,
    agents: agents::AgentCache,
    indexed_at: Option<Instant>,
    parsed: HashMap<(PathBuf, Option<u64>, bool), Parsed>,
    context: Option<ContextSnapshot>,
}

impl Rollouts {
    pub(super) fn new(home: PathBuf) -> Self {
        Self {
            home,
            index: Vec::new(),
            latest: HashMap::new(),
            agents: Default::default(),
            indexed_at: None,
            parsed: HashMap::new(),
            context: None,
        }
    }

    pub(super) fn context(
        &mut self,
        thread: Uuid,
        include_subagents: bool,
    ) -> Option<ContextSummary> {
        // 主日志未变化时子线程仍可能继续运行，只缓存主线程快照。
        let mut summary = self.context_snapshot(thread)?;
        if include_subagents {
            let agents = self.agent_calls(std::mem::take(&mut summary.links), None);
            summary.agent_threads = agents.threads.into_values().flatten().collect();
            summary.agent_calls = agents.calls.into_values().flatten().collect();
            summary.running_agents = !agents.running.is_empty();
            summary.missing_agents |= !agents.missing.is_empty();
            summary.unassigned = agents.unassigned.len();
            summary.agent_calls.extend(agents.unassigned);
        }
        Some(summary)
    }

    fn latest_file(&self, thread: Uuid) -> Option<&RolloutFile> {
        self.latest.get(&thread).map(|&i| &self.index[i])
    }

    fn context_snapshot(&mut self, thread: Uuid) -> Option<ContextSummary> {
        self.index();
        let file = self.latest_file(thread)?;
        let meta = fs::metadata(&file.path).ok()?;
        let length = meta.len();
        let modified = meta.modified().unwrap_or(file.modified);
        if let Some(cached) = &self.context {
            if cached.path == file.path && cached.length == length && cached.modified == modified {
                return Some(cached.summary.clone());
            }
        }
        // 分项只在打开详情时解析，平时的回复用量查询仍走轻量读取。
        let end = (!file.compressed).then_some(length);
        let history = read_context_file(&self.index, file, end, &mut HashSet::new()).ok()?;
        let summary = history.summary();
        // 缺失的前段可能稍后恢复，不能让未变化的末段锁住残缺快照。
        if summary.missing_agents {
            return Some(summary);
        }
        self.context = Some(ContextSnapshot {
            path: file.path.clone(),
            length,
            modified,
            summary: summary.clone(),
        });
        Some(summary)
    }

    fn index(&mut self) {
        if self
            .indexed_at
            .is_some_and(|at| at.elapsed() < Duration::from_secs(5))
        {
            return;
        }
        self.index.clear();
        for dir in ["sessions", "archived_sessions"] {
            index_files(&self.home.join(dir), &mut self.index);
        }
        self.index
            .sort_by_key(|file| std::cmp::Reverse(file.modified));
        // 一次建表，避免每次核对子线程版本都扫描整个实例的会话目录。
        self.latest.clear();
        let version = |i: usize| {
            let file = &self.index[i];
            let started = file
                .path
                .file_name()
                .and_then(|n| n.to_str())
                .and_then(|n| n.get(..28));
            (started, !file.compressed, file.modified)
        };
        for (i, file) in self.index.iter().enumerate() {
            let latest = self.latest.entry(file.thread_id).or_insert(i);
            if version(i) > version(*latest) {
                *latest = i;
            }
        }
        self.indexed_at = Some(Instant::now());
    }

    // 回复用量与窗口用量共用按文件版本缓存的日志，窗口不回溯父线程。
    pub(super) fn window_usage(&mut self, thread: Uuid) -> Option<Value> {
        self.index();
        let file = self
            .index
            .iter()
            .find(|file| !file.compressed && file.thread_id == thread)?
            .clone();
        let history = self.usage_history(&file, None, false)?;
        Some(serde_json::json!({
            "running": history.active.is_some(),
            "window": history.window.map(|(used, limit)| serde_json::json!({
                "usedTokens": used, "contextWindow": limit
            }))
        }))
    }

    fn usage_history(
        &mut self,
        file: &RolloutFile,
        end: Option<u64>,
        merge: bool,
    ) -> Option<&History> {
        let meta = fs::metadata(&file.path).ok()?;
        let length = meta.len();
        let modified = meta.modified().unwrap_or(file.modified);
        // 合并查询与详情共用续写链解析，分段快照和单文件缓存分开保存。
        if !file.compressed && end.is_some_and(|offset| offset > length) {
            return None;
        }
        let restore = file.compressed || (merge && file.segment_id != file.thread_id);
        let key = (file.path.clone(), end, restore);
        if !self.parsed.get(&key).is_some_and(|entry| {
            !entry.history.incomplete && entry.length == length && entry.modified == modified
        }) {
            let history = if restore {
                let boundary = end.or_else(|| (!file.compressed).then_some(length));
                read_context_file(&self.index, file, boundary, &mut HashSet::new())
                    .ok()?
                    .usage
            } else {
                read_history(&file.path, end.unwrap_or(length)).ok()?
            };
            if self.parsed.len() >= 40 {
                if let Some(oldest) = self
                    .parsed
                    .iter()
                    .min_by_key(|(_, value)| value.used)
                    .map(|(key, _)| key.clone())
                {
                    self.parsed.remove(&oldest);
                }
            }
            self.parsed.insert(
                key.clone(),
                Parsed {
                    history,
                    length,
                    modified,
                    used: Instant::now(),
                },
            );
        }
        let parsed = self.parsed.get_mut(&key).unwrap();
        parsed.used = Instant::now();
        Some(&parsed.history)
    }

    fn from_file(
        &mut self,
        file: &RolloutFile,
        end: Option<u64>,
        turns: &mut HashSet<Uuid>,
        output: &mut UsageReadings,
        visited: &mut HashSet<Uuid>,
        include_subagents: bool,
    ) {
        let Some(history) = self.usage_history(file, end, include_subagents) else {
            if end.is_some() {
                output.missing_agents.extend(turns.iter().copied());
            }
            return;
        };
        if history.incomplete {
            output.missing_agents.extend(turns.iter().copied());
        }
        // 关闭合并时仍需识别本轮是否有子线程，以决定是否展示统计范围。
        let links = history.links.clone();
        // 当前线程可能只负责调度；有启动记录的轮次仍需查询后代用量。
        let mut matched = HashSet::new();
        turns.retain(|id| {
            let Some(turn) = history.turns.get(id) else {
                if include_subagents && history.links.turns.contains(id) {
                    matched.insert(*id);
                }
                return true;
            };
            matched.insert(*id);
            output.calls.insert(*id, turn.usage().to_vec());
            if let Some(duration) = history.durations_ms_without_tools.get(id) {
                output.durations_ms_without_tools.insert(*id, *duration);
            }
            false
        });
        // 分叉文件只包含分叉之后的记录，旧回复按分叉时的字节边界回看父会话。
        let base = history
            .fork_base
            .or(history.base)
            .map(|base| (base.thread_id, base.end_byte_offset));
        let agents = self.agent_calls(links, Some(&matched));
        output.agent_threads.extend(agents.threads);
        if include_subagents {
            turns.retain(|id| !agents.calls.contains_key(id));
            output.agent_calls.extend(agents.calls);
            output.running_agents.extend(agents.running);
            output.missing_agents.extend(agents.missing);
        }
        if let Some((parent, offset)) =
            base.filter(|(parent, _)| !turns.is_empty() && visited.insert(*parent))
        {
            if let Some(file) = self
                .index
                .iter()
                .find(|file| file.segment_id == parent)
                .cloned()
            {
                self.from_file(
                    &file,
                    Some(offset),
                    turns,
                    output,
                    visited,
                    include_subagents,
                );
            } else {
                output.missing_agents.extend(turns.iter().copied());
            }
        }
    }

    pub(super) fn read(
        &mut self,
        thread: Option<Uuid>,
        turns: &[Uuid],
        include_subagents: bool,
    ) -> UsageReadings {
        self.index();
        let mut turns: HashSet<_> = turns.iter().copied().collect();
        let mut output = UsageReadings::default();
        // 已知会话时只查该会话及祖先。缺少会话 ID 的时间线按轮次从最近日志查起。
        let files: Vec<_> = if let Some(id) = thread.filter(|_| include_subagents) {
            self.latest_file(id).cloned().into_iter().collect()
        } else {
            self.index
                .iter()
                .filter(|file| !file.compressed && thread.is_none_or(|id| file.thread_id == id))
                .cloned()
                .collect()
        };
        for file in files {
            if turns.is_empty() {
                break;
            }
            if thread.is_none() && !self.parsed.contains_key(&(file.path.clone(), None, false)) {
                // 没有会话 ID 时先匹配轮次字符串，再解析可能对应的文件。
                let Ok(data) = fs::read(&file.path) else {
                    continue;
                };
                if !turns.iter().any(|id| {
                    let id = id.to_string();
                    let bytes = id.as_bytes();
                    data.windows(bytes.len()).any(|window| window == bytes)
                }) {
                    continue;
                }
            }
            let mut visited = HashSet::from([file.segment_id]);
            self.from_file(
                &file,
                None,
                &mut turns,
                &mut output,
                &mut visited,
                include_subagents,
            );
        }
        output
    }
}

#[cfg(test)]
mod tests;
