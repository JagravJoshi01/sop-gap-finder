// Posts the demo threads into a Slack channel, each message under its mock author name.
// Safe to run again: a thread that was already posted (recorded in slack_seed) is skipped.
// `slack` is a Slack WebClient. `db` is a pg client.

const PAUSE_MS = 1100; // Slack allows about one message per second per channel

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function findChannel(slack, name) {
  let cursor;
  do {
    const res = await slack.conversations.list({ types: "public_channel", exclude_archived: true, limit: 1000, cursor });
    const found = (res.channels || []).find((c) => c.name === name);
    if (found) return found;
    cursor = res.response_metadata?.next_cursor;
  } while (cursor);
  throw new Error(`There is no public channel called #${name}. Create it in Slack first.`);
}

async function seedThreads(db, slack, { channelName, log = console.log, pauseMs = PAUSE_MS }) {
  const channel = await findChannel(slack, channelName);
  if (!channel.is_member) await slack.conversations.join({ channel: channel.id });

  const done = new Set((await db.query("select key from slack_seed where kind = 'thread'")).rows.map((r) => r.key));
  const threads = (await db.query("select thread_id from threads order by thread_id")).rows;
  const counts = { threads: 0, messages: 0, skipped: 0 };

  for (const { thread_id: threadId } of threads) {
    if (done.has(threadId)) {
      counts.skipped++;
      continue;
    }
    const messages = (await db.query("select message_id, author, text from messages where thread_id = $1 order by seq", [threadId])).rows;
    let rootTs = null;
    for (const m of messages) {
      const res = await slack.chat.postMessage({
        channel: channel.id,
        text: m.text,
        username: m.author || "Ops",
        thread_ts: rootTs || undefined,
        unfurl_links: false,
      });
      if (!rootTs) {
        rootTs = res.ts;
        await db.query("insert into slack_seed (kind, key, ts, channel) values ('thread', $1, $2, $3) on conflict do nothing", [threadId, rootTs, channel.id]);
      }
      await db.query("insert into slack_seed (kind, key, ts, channel) values ('message', $1, $2, $3) on conflict do nothing", [m.message_id, res.ts, channel.id]);
      counts.messages++;
      await sleep(pauseMs);
    }
    counts.threads++;
    log(`posted thread ${threadId} (${messages.length} messages)`);
  }
  return { channel: channel.name, ...counts };
}

module.exports = { seedThreads, findChannel };
