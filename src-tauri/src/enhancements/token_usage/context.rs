use super::rollout::{AgentLinks, GenerationUsage, History, RequestUsage};
use serde::Serialize;
use serde_json::Value;
use std::{collections::BTreeMap, io::BufRead, ops::Range};

type Breakdown = BTreeMap<&'static str, u64>;

#[derive(Clone, Copy, Serialize)]
pub(super) struct CacheUsage {
    input: u64,
    cached: u64,
}

#[derive(Clone, Serialize)]
pub(super) struct ContextSummary {
    compactions: u64,
    breakdown: Breakdown,
    cache: Option<CacheUsage>,
    generation: Option<GenerationUsage>,
    calls: Vec<RequestUsage>,
    #[serde(skip)]
    pub(super) links: AgentLinks,
    #[serde(rename = "agentCalls", skip_serializing_if = "Vec::is_empty")]
    pub(super) agent_calls: Vec<RequestUsage>,
    #[serde(
        rename = "agentThreads",
        skip_serializing_if = "std::collections::HashSet::is_empty"
    )]
    pub(super) agent_threads: std::collections::HashSet<uuid::Uuid>,
    #[serde(rename = "runningAgents", skip_serializing_if = "std::ops::Not::not")]
    pub(super) running_agents: bool,
    #[serde(rename = "missingAgents", skip_serializing_if = "std::ops::Not::not")]
    pub(super) missing_agents: bool,
    #[serde(rename = "unassignedRequests")]
    pub(super) unassigned: usize,
}

#[derive(Clone, Default)]
struct Window {
    breakdown: Breakdown,
    explicit_base: bool,
}

#[derive(Default)]
pub(super) struct ContextHistory {
    base_tokens: u64,
    compactions: u64,
    window: Window,
    turn_starts: Vec<Window>,
    pub(super) usage: History,
}

fn estimated_tokens(text: &str) -> u64 {
    // 会话日志没有模型的分项用量，按 UTF-8 每四字节约一个 Token 估算。
    text.len().div_ceil(4) as u64
}

const INSTRUCTION_SECTIONS: &[(&str, &str, &str)] = &[
    ("<skills_instructions>", "</skills_instructions>", "skills"),
    ("<skill>", "</skill>", "skills"),
    (
        "<plugins_instructions>",
        "</plugins_instructions>",
        "plugins",
    ),
    ("<user_instructions>", "</user_instructions>", "rules"),
    ("<INSTRUCTIONS>", "</INSTRUCTIONS>", "rules"),
    ("# AGENTS.md instructions for", "</INSTRUCTIONS>", "rules"),
    (
        "<environment_context>",
        "</environment_context>",
        "systemPrompt",
    ),
    ("<multi_agent_mode>", "</multi_agent_mode>", "subagents"),
    ("<tools>", "</tools>", "systemTools"),
    (
        "<base_instructions>",
        "</base_instructions>",
        "systemPrompt",
    ),
];

fn markdown_skills(text: &str) -> Option<Range<usize>> {
    let mut start = None;
    let mut offset = 0;
    for line in text.split_inclusive('\n') {
        if let Some((marks, heading)) = line.trim().split_once(' ') {
            if (1..=6).contains(&marks.len()) && marks.bytes().all(|mark| mark == b'#') {
                if let Some((start, depth)) = start {
                    if marks.len() <= depth {
                        return Some(start..offset);
                    }
                } else if matches!(
                    heading.trim(),
                    "Using skills" | "Skills" | "Available skills"
                ) {
                    start = Some((offset, marks.len()));
                }
            }
        }
        offset += line.len();
    }
    start.map(|(start, _)| start..text.len())
}

impl Window {
    fn add(&mut self, category: &'static str, tokens: u64) {
        if tokens > 0 {
            *self.breakdown.entry(category).or_default() += tokens;
        }
    }

    fn message(&mut self, role: &str, mut text: &str) {
        let instruction = matches!(role, "developer" | "system");
        if instruction || role == "user" {
            // 宿主会将规则和技能放进带标记的文本，也可能在规则末尾接上用户提问。
            loop {
                text = text.trim_start();
                let Some(&(open, close, category)) = INSTRUCTION_SECTIONS
                    .iter()
                    .find(|(open, ..)| text.starts_with(open))
                else {
                    break;
                };
                let end = text.find(close).map_or(text.len(), |at| at + close.len());
                self.add(category, estimated_tokens(&text[..end]));
                self.explicit_base |= open == "<base_instructions>";
                text = &text[end..];
            }
        }
        // 已注入的技能说明也可能是开发者消息里的 Markdown 章节。
        if let Some(section) = instruction.then(|| markdown_skills(text)).flatten() {
            let other =
                estimated_tokens(&text[..section.start]) + estimated_tokens(&text[section.end..]);
            self.add("skills", estimated_tokens(&text[section]));
            self.add("systemPrompt", other);
            return;
        }
        self.add(
            if instruction {
                "systemPrompt"
            } else {
                "messages"
            },
            estimated_tokens(text),
        );
    }

    fn item(&mut self, item: &Value) {
        match item["type"].as_str() {
            Some("message" | "agent_message") => {
                let role = item["role"].as_str().unwrap_or("assistant");
                if let Some(content) = item["content"].as_array() {
                    for part in content {
                        if let Some(text) = part["text"].as_str() {
                            self.message(role, text);
                        }
                    }
                }
            }
            Some("additional_tools" | "tool_search_output") => {
                if let Some(tools) = item["tools"].as_array() {
                    for tool in tools {
                        let name = tool["name"].as_str().unwrap_or_default();
                        let category = if name.starts_with("mcp__") {
                            "mcpTools"
                        } else if name.starts_with("multi_agent") || name == "spawn_agent" {
                            "subagents"
                        } else {
                            "systemTools"
                        };
                        self.add(category, estimated_tokens(&tool.to_string()));
                    }
                }
            }
            Some("function_call" | "custom_tool_call") => {
                for field in ["name", "arguments", "input"] {
                    if let Some(text) = item[field].as_str() {
                        self.add("messages", estimated_tokens(text));
                    }
                }
            }
            Some("function_call_output" | "custom_tool_call_output") => {
                let output = &item["output"];
                // 只统计工具结果的文字内容，图片和附件的编码长度不代表 Token 用量。
                if let Some(text) = output.as_str() {
                    self.add("messages", estimated_tokens(text));
                } else if let Some(parts) = output.as_array() {
                    for part in parts {
                        if let Some(text) = part["text"].as_str() {
                            self.add("messages", estimated_tokens(text));
                        }
                    }
                }
            }
            // 压缩数据和加密推理的用量由界面从官方总量归入「未归类」。
            _ => {}
        }
    }
}

impl ContextHistory {
    pub(super) fn begin_fork(&mut self) {
        self.compactions = 0;
        self.usage = History::default();
    }

    fn item(&mut self, item: &Value) {
        let before =
            (item["type"] == "message" && item["role"] == "user").then(|| self.window.clone());
        self.window.item(item);
        if let Some(before) = before {
            let has_text =
                self.window.breakdown.get("messages") != before.breakdown.get("messages");
            let has_attachment = item["content"].as_array().is_some_and(|parts| {
                parts.iter().any(|part| {
                    matches!(part["type"].as_str(), Some("input_image" | "input_audio"))
                })
            });
            // 压缩后的保留消息也可能被回滚。只有实际用户输入才建立轮次边界。
            if has_text || has_attachment {
                self.turn_starts.push(before);
            }
        }
    }

    pub(super) fn record(&mut self, row: &Value, ordinal: u64) {
        // 历史消息仍占据窗口，计费从子线程自己的起始记录开始。
        if ordinal == 0 || ordinal >= self.usage.usage_start {
            self.usage.record(row);
        }
        let payload = &row["payload"];
        match row["type"].as_str() {
            Some("session_meta") => {
                if let Some(text) = payload["base_instructions"]["text"].as_str() {
                    self.base_tokens = estimated_tokens(text);
                }
            }
            Some("response_item") => self.item(payload),
            Some("compacted") => {
                self.compactions += 1;
                self.turn_starts.clear();
                // 压缩记录替换整个窗口，只统计压缩后保留的记录和后续消息。
                self.window.breakdown.clear();
                self.window.explicit_base = false;
                if let Some(items) = payload["replacement_history"].as_array() {
                    for item in items {
                        self.item(item);
                    }
                } else if let Some(text) = payload["message"].as_str() {
                    self.window.add("messages", estimated_tokens(text));
                }
            }
            Some("event_msg") => match payload["type"].as_str() {
                Some("thread_rolled_back") => {
                    if let Some(turns) = payload["num_turns"].as_u64().filter(|n| *n > 0) {
                        let start = self.turn_starts.len().saturating_sub(turns as usize);
                        if let Some(window) = self.turn_starts.get(start) {
                            self.window = window.clone();
                            self.turn_starts.truncate(start);
                        }
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }

    pub(super) fn read(&mut self, mut reader: impl BufRead) -> std::io::Result<()> {
        let mut line = Vec::new();
        let mut ordinal = 0;
        while reader.read_until(b'\n', &mut line)? > 0 {
            ordinal += 1;
            let prefix = &line[..line.len().min(512)];
            if [
                b"\"response_item\"".as_slice(),
                b"\"turn_context\"",
                b"\"compacted\"",
                b"\"SubAgentActivity\"",
                b"\"collab_agent_spawn_end\"",
                b"\"token_usage_record\"",
                b"\"token_count\"",
                b"\"thread_rolled_back\"",
                b"\"task_started\"",
                b"\"turn_started\"",
                b"\"task_complete\"",
                b"\"turn_completed\"",
                b"\"turn_aborted\"",
            ]
            .iter()
            .any(|key| prefix.windows(key.len()).any(|window| window == *key))
            {
                if let Ok(row) = serde_json::from_slice(&line) {
                    self.record(&row, ordinal);
                }
            }
            line.clear();
        }
        Ok(())
    }

    pub(super) fn summary(mut self) -> ContextSummary {
        if !self.window.explicit_base {
            self.window.add("systemPrompt", self.base_tokens);
        }
        ContextSummary {
            compactions: self.compactions,
            breakdown: self.window.breakdown,
            cache: self
                .usage
                .session_input()
                .map(|(input, cached)| CacheUsage { input, cached }),
            generation: self.usage.generation(),
            calls: self.usage.session_calls(),
            links: self.usage.links,
            agent_calls: Vec::new(),
            agent_threads: Default::default(),
            running_agents: false,
            missing_agents: self.usage.incomplete,
            unassigned: 0,
        }
    }
}
