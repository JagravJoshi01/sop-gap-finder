// Sync Slack threads into threads and messages.
// - A thread we seeded (slack_seed) is matched to our thread ID. Its messages are matched by their Slack ts.
// - A message edited in Slack updates our text. A new reply in a known thread is added.
// - A thread we do not know is counted and reported, not imported (it has no ticket or SOP yet).
// Author names and times of existing messages are never overwritten.
// `client` is a pg client. `slack` is a Slack WebClient (created from SLACK_BOT_TOKEN when not given).
const { recordSource } = require("./sources");
const { findChannel } = require("./slack-seed");

const REAL_MESSAGE = (m) => !m.subtype || m.subtype === "bot_message" || m.subtype === "thread_broadcast";

// Slack sends & < > as HTML entities. Turn them back so "T&S" stays "T&S".
const fromSlack = (text) => String(text ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

async function allPages(fetchPage) {
  const out = [];
  let cursor;
  do {
    const res = await fetchPage(cursor);
    out.push(...(res.messages || []));
    cursor = res.response_metadata?.next_cursor;
  } while (cursor);
  return out;
}

function defaultSlack() {
  const { WebClient } = require("@slack/web-api");
  return new WebClient(process.env.SLACK_BOT_TOKEN);
}

async function syncSlack(client, slack = defaultSlack(), channelName = process.env.SLACK_CHANNEL || "rider-ops") {
  try {
    const channel = await findChannel(slack, channelName);
    const roots = await allPages((cursor) => slack.conversations.history({ channel: channel.id, limit: 200, cursor }));

    const threadByTs = new Map((await client.query("select key, ts from slack_seed where kind = 'thread'")).rows.map((r) => [r.ts, r.key]));
    const messageByTs = new Map((await client.query("select key, ts from slack_seed where kind = 'message'")).rows.map((r) => [r.ts, r.key]));
    const counts = { threads: 0, messages: 0, edited: 0, new: 0, unknownThreads: 0 };

    for (const root of roots.filter(REAL_MESSAGE)) {
      const threadId = threadByTs.get(root.ts);
      if (!threadId) {
        counts.unknownThreads++;
        continue;
      }
      counts.threads++;
      const slackMessages = (await allPages((cursor) => slack.conversations.replies({ channel: channel.id, ts: root.ts, limit: 200, cursor }))).filter(REAL_MESSAGE);
      const known = new Map((await client.query("select message_id, text, seq from messages where thread_id = $1", [threadId])).rows.map((r) => [r.message_id, r]));
      let nextSeq = Math.max(0, ...[...known.values()].map((m) => m.seq)) + 1;

      for (const m of slackMessages) {
        counts.messages++;
        const text = fromSlack(m.text);
        const messageId = messageByTs.get(m.ts);
        if (messageId && known.has(messageId)) {
          if (known.get(messageId).text !== text) {
            await client.query("update messages set text = $2 where message_id = $1", [messageId, text]);
            counts.edited++;
          }
        } else if (!messageId) {
          const newId = `${threadId}-M${String(nextSeq).padStart(2, "0")}`;
          await client.query(
            "insert into messages (message_id, thread_id, seq, posted_at, author, author_role, text) values ($1, $2, $3, to_timestamp($4), $5, null, $6)",
            [newId, threadId, nextSeq, Number(m.ts), m.username || m.user || "unknown", text]
          );
          await client.query("insert into slack_seed (kind, key, ts, channel) values ('message', $1, $2, $3)", [newId, m.ts, channel.id]);
          nextSeq++;
          counts.new++;
        }
      }
      await client.query("update threads set message_count = (select count(*) from messages where thread_id = $1) where thread_id = $1", [threadId]);
    }

    const changed = counts.edited + counts.new;
    const message =
      `${counts.threads} threads, ${counts.messages} messages read. ` +
      (changed ? `${counts.new} new and ${counts.edited} edited messages saved.` : "No changes.") +
      (counts.unknownThreads ? ` ${counts.unknownThreads} thread(s) not in the database were ignored.` : "");
    await recordSource(client, "slack", { status: "ok", message, counts });
    return { counts, message };
  } catch (err) {
    await recordSource(client, "slack", { status: "failed", error: err.message });
    throw err;
  }
}

module.exports = { syncSlack };
