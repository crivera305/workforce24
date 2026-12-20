# Slack

Use Slack as the support operations surface, not a generic messenger.

## Scope
- Support/ops channels, DMs, and private incident threads
- Looking up workspace members when `slack.users.*` is enabled
- Sending channel or direct messages when chat/send procedures are enabled
- Slack Workflow Builder shortcuts for paging and intake
- Canvases or pinned runbooks linked from the channel

## Send a channel message
1. Confirm the destination channel (id like `C…` or `#name` the bot can post to).
2. Keep the message short and actionable; put detail in a thread when needed.
3. Prefer the `slack.chat.postMessage` / `slack.send-channel-message` capability.
4. Do not include secrets, tokens, or full payment data.

## Message a person (DM)
1. Resolve the person with `slack.users.lookupByEmail` (email) or `slack.users.list` (name) when those tools are enabled.
2. Open a DM with `slack.conversations.open` / `slack.send-direct-message` when needed, then post with `slack.chat.postMessage`.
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
