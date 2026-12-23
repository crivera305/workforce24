# Slack

Use Slack as the support operations surface, not a generic messenger.

## Scope
- Support/ops channels, DMs, and private incident threads
- Looking up workspace members when `slack.user` is enabled
- Sending channel or direct messages when chat/send procedures are enabled
- Slack Workflow Builder shortcuts for paging and intake
- Canvases or pinned runbooks linked from the channel

## Read recent messages / summarize updates
1. Use the `slack_read_messages` tool when asked to summarize recent Slack updates or inspect a channel.
2. Omit `channel` to read across every channel the bot has joined, or pass `#channel-name` / channel id for one channel.
3. Use `since_days` (default 7), `limit`, `oldest`, `latest`, or `thread_ts` to narrow results.
4. Summarize only what the tool returned, grouping by channel with who said what and open items. If the bot is not in a channel, say so and suggest inviting the bot — never invent messages.
5. Requires bot scopes `channels:history` and `groups:history`; thread replies use `conversations.replies`.

## Send a channel message
1. Confirm the destination channel (id like `C…` or `#name` the bot can post to).
2. Keep the message short and actionable; put detail in a thread when needed.
3. Prefer the `slack.message` / `slack.message.send-channel` capability.
4. Workspace image/video embeds such as `![alt](/api/team/…/workspace/file?path=…&raw=1)` (or relative paths like `images/result.png`) are uploaded to Slack as real attachments automatically when included in your reply. Include the embed Markdown returned by image/video tools verbatim; do not paste raw paths or say you cannot send images.
5. Do not include secrets, tokens, or full payment data.

## Message a person (DM)
1. Resolve the person with `slack.user` (email/name) or `slack.user.lookup` when those are enabled.
2. Open a DM with `slack.channel` / `slack.message.send-direct` when needed, then post with `slack.message`.
3. If user lookup is not enabled, ask for a Slack user id (`U…`) or email — do not invent one.

## How to coordinate a case
1. Post a short intake summary to the designated support ops channel.
2. Start a thread for the case; keep customer PII out of the top-level message when possible.
3. Trigger the on-call Workflow Builder shortcut when severity requires it.
4. Link the Zendesk/Intercom/Jira record in the thread.
5. Update the thread with status changes until the case is closed.

## Do not
- Page on-call for low-severity FAQ questions
- Paste secrets, tokens, or full card numbers into Slack
- Duplicate the same alert across multiple channels without need
- Claim you looked up a user or sent a DM without a host result
