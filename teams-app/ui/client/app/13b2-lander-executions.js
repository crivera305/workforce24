// 13b2-lander-executions.js — Renders the "Run executions" lander example.
// One member (Support Specialist) running 24 executions in a day. Each row is
// clickable and shows its own analytics, logs, and run details.
(() => {
  const root = document.querySelector(".lander-exe");
  if (!root) return;
  const list = root.querySelector(".lander-exe-list");
  const detail = root.querySelector(".lander-exe-detail");
  if (!list || !detail) return;

  const MEMBER = { name: "Support Specialist", initials: "SS" };

  const RUN_TYPES = {
    "one-time": { label: "One time" },
    scheduled: { label: "Scheduled" },
    webhook: { label: "Webhook" },
  };

  const STATUS = {
    done: {
      label: "Completed",
      icon: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    },
    waiting: {
      label: "Awaiting approval",
      icon: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>',
    },
    running: {
      label: "Running",
      icon: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.2-8.56"/></svg>',
    },
  };

  const LOG_KIND = {
    trigger: "Trigger",
    schedule: "Schedule",
    member: "Member",
    tool: "Tool",
    draft: "Draft",
    action: "Action",
    approval: "Approval",
  };

  const LOG_STATE = {
    done: "Done",
    waiting: "Waiting",
    running: "Running",
    pending: "Queued",
  };

  const m = (value, label, sub) => ({ value, label, sub });
  const l = (type, state, time, title, detail) => ({ type, state, time, title, detail });

  const RUNS = [
    {
      key: "queue-sweep",
      title: "Daily support queue sweep",
      when: "now",
      status: "running",
      kicker: "Running run · Daily support queue sweep",
      heading: "Sweeping the support queue for SLA risks",
      desc: "Scanning open HubSpot tickets, flagging breached SLAs, and preparing the morning handoff for the support team.",
      duration: "6m elapsed",
      started: "Today, 1:20 AM",
      type: "scheduled",
      trigger: "Scheduled · Every 30 minutes",
      runId: "run_9e4b17",
      approval: "You · not required yet",
      outcome: "Running",
      metrics: [
        m("24", "Tickets scanned", "Open queue"),
        m("2", "SLA risks found", "Flagged in Slack"),
        m("9.6k", "Tokens used", "2 model calls"),
        m("$0.06", "Est. cost", "so far"),
      ],
      logs: [
        l("schedule", "done", "01:20:00", "Queue sweep started", "Every 30 minutes · triggered from scheduler"),
        l("tool", "done", "01:20:04", "hubspot.tickets.search called", "Fetched 24 open tickets"),
        l("tool", "done", "01:20:19", "slack.channel called", "Checked #support for unanswered threads"),
        l("member", "running", "01:20:31", "Support Specialist reviewing SLA risks", "Drafting summary for #support-ops"),
        l("action", "pending", "01:20:45", "slack.message queued", "Will post queue summary in Slack"),
      ],
    },
    {
      key: "ticket-4821",
      title: "New support request #4821",
      when: "2m ago",
      status: "done",
      kicker: "Completed run · New support request",
      heading: "Triaged ticket #4821 and drafted a reply",
      desc: "Classified an incoming billing question, drafted a response, and sent it after human approval.",
      duration: "1m 12s",
      started: "Today, 1:06 AM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_7c1d90",
      approval: "You · approved reply",
      outcome: "Completed",
      metrics: [
        m("1", "Ticket triaged", "Within SLA"),
        m("18m", "Time saved", "vs. manual triage"),
        m("24.4k", "Tokens used", "3 model calls"),
        m("$0.18", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "01:06:02", "New ticket #4821 received", "HubSpot · Acme Co — Billing question"),
        l("member", "done", "01:06:04", "Support Specialist classified ticket", "Category: Billing · Priority: Normal"),
        l("tool", "done", "01:06:18", "hubspot.tickets.update called", "Added billing tag and set owner"),
        l("draft", "done", "01:06:41", "Reply draft prepared", "Asked for invoice and account ID"),
        l("approval", "done", "01:06:52", "Human approved reply", "You reviewed the draft and approved"),
        l("action", "done", "01:07:04", "Reply sent in HubSpot", "Customer notified by email"),
      ],
    },
    {
      key: "ticket-4820",
      title: "Draft reply #4820",
      when: "5m ago",
      status: "waiting",
      kicker: "Awaiting approval run · Refund question",
      heading: "Drafted a response to a refund question",
      desc: "Prepared a refund-policy reply and paused for human approval before sending.",
      duration: "48s",
      started: "Today, 1:03 AM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_4f8a11",
      approval: "You · pending",
      outcome: "Awaiting approval",
      metrics: [
        m("1", "Draft prepared", "Refund policy"),
        m("12m", "Time saved", "vs. manual reply"),
        m("8.9k", "Tokens used", "2 model calls"),
        m("$0.07", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "01:03:10", "New ticket #4820 received", "HubSpot · Northwind — Refund request"),
        l("member", "done", "01:03:14", "Support Specialist reviewed order history", "Found completed order #A-1092"),
        l("tool", "done", "01:03:26", "hubspot.notes.create called", "Attached order and refund policy"),
        l("draft", "done", "01:03:46", "Reply draft prepared", "Offered refund within policy window"),
        l("approval", "waiting", "01:03:58", "Human approval requested", "Waiting on you — notification sent to Slack"),
      ],
    },
    {
      key: "ticket-4819",
      title: "Escalate #4819",
      when: "11m ago",
      status: "done",
      kicker: "Completed run · Escalation to engineering",
      heading: "Escalated a recurring API failure to engineering",
      desc: "Reproduced the customer's API error, gathered logs, and opened an engineering handoff note.",
      duration: "1m 34s",
      started: "Today, 12:58 AM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_2a6c45",
      approval: "You · approved escalation",
      outcome: "Completed",
      metrics: [
        m("1", "Ticket escalated", "Assigned to SE"),
        m("21m", "Time saved", "vs. manual triage"),
        m("14.2k", "Tokens used", "3 model calls"),
        m("$0.11", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "12:58:03", "Ticket #4819 escalated by customer", "HubSpot · Contoso — API returning 500"),
        l("member", "done", "12:58:09", "Support Specialist gathered error details", "Endpoint /v1/contacts failing since 12:40"),
        l("tool", "done", "12:58:24", "hubspot.tickets.update called", "Linked ticket and attached logs"),
        l("draft", "done", "12:58:47", "Engineering handoff note prepared", "Steps to reproduce and impact summary"),
        l("action", "done", "12:59:12", "Escalation posted to #engineering", "Support Specialist notified the on-call engineer"),
        l("approval", "done", "12:59:37", "Human approved escalation", "You confirmed priority and owner"),
      ],
    },
    {
      key: "ticket-4817",
      title: "Billing ticket #4817",
      when: "18m ago",
      status: "done",
      kicker: "Completed run · Billing inquiry",
      heading: "Tagged and routed a billing inquiry",
      desc: "Classified a billing question, applied the right tags, and routed it to the billing queue.",
      duration: "42s",
      started: "Today, 12:51 AM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_8b3e20",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("1", "Ticket routed", "Billing queue"),
        m("9m", "Time saved", "vs. manual triage"),
        m("5.1k", "Tokens used", "1 model call"),
        m("$0.04", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "12:51:20", "New ticket #4817 received", "HubSpot · Fabrikam — Invoice question"),
        l("member", "done", "12:51:23", "Support Specialist classified ticket", "Category: Billing · Priority: Low"),
        l("tool", "done", "12:51:33", "hubspot.tickets.update called", "Added billing tag and assigned queue"),
        l("action", "done", "12:51:55", "Ticket routed to billing queue", "Owner set to Billing team"),
      ],
    },
    {
      key: "ticket-4816",
      title: "Refund request #4816",
      when: "26m ago",
      status: "done",
      kicker: "Completed run · Refund review",
      heading: "Reviewed refund eligibility for ticket #4816",
      desc: "Checked order history and refund policy, then updated the ticket with a clear recommendation.",
      duration: "1m 05s",
      started: "Today, 12:43 AM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_6d9f02",
      approval: "You · approved refund",
      outcome: "Completed",
      metrics: [
        m("1", "Refund reviewed", "Policy matched"),
        m("15m", "Time saved", "vs. manual review"),
        m("10.3k", "Tokens used", "2 model calls"),
        m("$0.08", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "12:43:05", "Refund request #4816 received", "HubSpot · Tailspin — Damaged item"),
        l("tool", "done", "12:43:11", "hubspot.contacts.get called", "Loaded order and account history"),
        l("member", "done", "12:43:29", "Support Specialist checked refund policy", "Eligible under 30-day guarantee"),
        l("draft", "done", "12:43:52", "Refund recommendation prepared", "Full refund with prepaid return label"),
        l("approval", "done", "12:44:10", "Human approved refund", "You confirmed in Slack"),
      ],
    },
    {
      key: "follow-up-4814",
      title: "Follow-up reminder #4814",
      when: "35m ago",
      status: "done",
      kicker: "Completed run · Follow-up reminder",
      heading: "Sent a follow-up reminder to an idle customer",
      desc: "Found a ticket waiting on customer input and sent a friendly reminder.",
      duration: "31s",
      started: "Today, 12:34 AM",
      type: "scheduled",
      trigger: "Scheduled · Follow-up sweep",
      runId: "run_3e5a78",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("1", "Reminder sent", "Idle 48h"),
        m("7m", "Time saved", "vs. manual check"),
        m("3.4k", "Tokens used", "1 model call"),
        m("$0.03", "Est. cost", "1 member run"),
      ],
      logs: [
        l("schedule", "done", "12:34:00", "Follow-up sweep started", "Checks tickets idle for 48 hours"),
        l("tool", "done", "12:34:04", "hubspot.tickets.search called", "Found 1 ticket awaiting customer reply"),
        l("member", "done", "12:34:14", "Support Specialist drafted reminder", "Polite follow-up on ticket #4814"),
        l("action", "done", "12:34:28", "Reminder sent", "Email delivered to customer"),
      ],
    },
    {
      key: "thread-4812",
      title: "Thread summary #4812",
      when: "44m ago",
      status: "done",
      kicker: "Completed run · Thread summary",
      heading: "Summarized a long customer email thread",
      desc: "Condensed a 14-message thread into the key issue, decision, and next step.",
      duration: "38s",
      started: "Today, 12:25 AM",
      type: "one-time",
      trigger: "One time · Support Specialist",
      runId: "run_5c7b31",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("14", "Messages summarized", "Thread #4812"),
        m("10m", "Time saved", "vs. manual reading"),
        m("7.8k", "Tokens used", "1 model call"),
        m("$0.06", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "12:25:10", "Summary requested", "Manual run from ticket #4812"),
        l("tool", "done", "12:25:15", "hubspot.tickets.get called", "Fetched 14 thread messages"),
        l("member", "done", "12:25:33", "Support Specialist summarized thread", "Issue, decision, and next step"),
        l("action", "done", "12:25:46", "Summary pinned to ticket", "Visible to the support team"),
      ],
    },
    {
      key: "order-4810",
      title: "Order status #4810",
      when: "53m ago",
      status: "done",
      kicker: "Completed run · Order status",
      heading: "Looked up an order and replied with tracking",
      desc: "Fetched order status, confirmed the delivery window, and sent the tracking link.",
      duration: "27s",
      started: "Today, 12:16 AM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_1b4c69",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("1", "Order checked", "Shipped"),
        m("6m", "Time saved", "vs. manual lookup"),
        m("2.9k", "Tokens used", "1 model call"),
        m("$0.02", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "12:16:02", "Order status question #4810", "HubSpot · Wingtip — Where is my order?"),
        l("tool", "done", "12:16:07", "hubspot.tickets.get called", "Found linked order #W-8841"),
        l("member", "done", "12:16:17", "Support Specialist composed reply", "Shared tracking link and delivery window"),
        l("action", "done", "12:16:28", "Reply sent in HubSpot", "Customer notified by email"),
      ],
    },
    {
      key: "sla-4808",
      title: "SLA breach alert #4808",
      when: "1h ago",
      status: "done",
      kicker: "Completed run · SLA monitor",
      heading: "Flagged an SLA breach and notified the team",
      desc: "Detected a nearing SLA breach and posted an alert to the support channel.",
      duration: "22s",
      started: "Today, 12:08 AM",
      type: "scheduled",
      trigger: "Scheduled · SLA monitor",
      runId: "run_0f2d94",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("1", "SLA breach", "4h remaining"),
        m("5m", "Time saved", "vs. manual monitoring"),
        m("2.1k", "Tokens used", "1 model call"),
        m("$0.02", "Est. cost", "1 member run"),
      ],
      logs: [
        l("schedule", "done", "12:08:00", "SLA monitor started", "Checks open tickets every 15 minutes"),
        l("tool", "done", "12:08:03", "hubspot.tickets.search called", "Found ticket #4808 nearing SLA"),
        l("member", "done", "12:08:12", "Support Specialist drafted alert", "Priority: High · 4h remaining"),
        l("action", "done", "12:08:21", "Alert posted to #support", "Assigned to on-call agent"),
      ],
    },
    {
      key: "reopen-4806",
      title: "Reopened ticket #4806",
      when: "1h ago",
      status: "done",
      kicker: "Completed run · Reopened ticket",
      heading: "Investigated a reopened customer ticket",
      desc: "Read the new customer reply, updated the issue summary, and routed the ticket back to the right owner.",
      duration: "58s",
      started: "Today, 12:02 AM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_7e6a13",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("1", "Ticket reopened", "Back to Billing"),
        m("11m", "Time saved", "vs. manual triage"),
        m("6.7k", "Tokens used", "2 model calls"),
        m("$0.05", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "12:02:11", "Ticket #4806 reopened", "Customer replied: issue still happening"),
        l("member", "done", "12:02:18", "Support Specialist read customer reply", "Confirmed recurring login problem"),
        l("tool", "done", "12:02:31", "hubspot.tickets.update called", "Updated summary and reopened status"),
        l("action", "done", "12:02:58", "Routed to technical queue", "Owner changed to Technical Specialist"),
      ],
    },
    {
      key: "kb-4803",
      title: "KB answer #4803",
      when: "2h ago",
      status: "done",
      kicker: "Completed run · Knowledge base answer",
      heading: "Suggested a knowledge base answer for #4803",
      desc: "Matched the customer question to a help article and drafted a concise answer.",
      duration: "34s",
      started: "Yesterday, 11:48 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_6a1f57",
      approval: "You · approved reply",
      outcome: "Completed",
      metrics: [
        m("3", "Articles matched", "Help center"),
        m("8m", "Time saved", "vs. manual search"),
        m("4.6k", "Tokens used", "1 model call"),
        m("$0.04", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "23:48:02", "Question received #4803", "HubSpot · Litware — How to reset password?"),
        l("tool", "done", "23:48:08", "knowledge_base_search called", "Found 3 matching help articles"),
        l("member", "done", "23:48:20", "Support Specialist drafted answer", "Step-by-step password reset"),
        l("approval", "done", "23:48:30", "Human approved reply", "You approved in Slack"),
        l("action", "done", "23:48:39", "Reply sent in HubSpot", "Customer notified by email"),
      ],
    },
    {
      key: "churn-4801",
      title: "Churn-risk escalation #4801",
      when: "2h ago",
      status: "waiting",
      kicker: "Awaiting approval run · Churn risk",
      heading: "Escalated a churn-risk account for review",
      desc: "Detected negative sentiment on an enterprise ticket and prepared an escalation brief for approval.",
      duration: "1m 20s",
      started: "Yesterday, 11:32 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_2c9d64",
      approval: "You · pending",
      outcome: "Awaiting approval",
      metrics: [
        m("1", "Account flagged", "Enterprise"),
        m("25m", "Time saved", "vs. manual review"),
        m("12.1k", "Tokens used", "3 model calls"),
        m("$0.09", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "23:32:04", "High-priority ticket #4801 received", "HubSpot · Proseware — Escalation language"),
        l("tool", "done", "23:32:10", "hubspot.contacts.get called", "Account: Proseware · ARR $48k"),
        l("member", "done", "23:32:29", "Support Specialist assessed churn risk", "Sentiment negative · renewal in 45 days"),
        l("draft", "done", "23:33:01", "Escalation brief prepared", "Suggested owner: Customer Success"),
        l("approval", "waiting", "23:33:16", "Human approval requested", "Waiting on you — posted to #support-ops"),
      ],
    },
    {
      key: "duplicate-4799",
      title: "Duplicate merge #4799",
      when: "3h ago",
      status: "done",
      kicker: "Completed run · Duplicate merge",
      heading: "Merged duplicate tickets for the same outage",
      desc: "Identified three tickets describing the same incident and merged them into the primary thread.",
      duration: "49s",
      started: "Yesterday, 10:44 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_5d3a82",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("2", "Duplicates merged", "Same outage"),
        m("13m", "Time saved", "vs. manual merge"),
        m("7.2k", "Tokens used", "2 model calls"),
        m("$0.06", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "22:44:02", "New ticket #4799 received", "HubSpot · Adventure Works — Dashboard down"),
        l("tool", "done", "22:44:08", "hubspot.tickets.search called", "Found 2 similar open tickets"),
        l("member", "done", "22:44:23", "Support Specialist confirmed duplicate", "Same outage window and error code"),
        l("action", "done", "22:44:40", "Merged tickets into #4796", "Customers linked to primary thread"),
      ],
    },
    {
      key: "csat-4797",
      title: "CSAT follow-up #4797",
      when: "3h ago",
      status: "done",
      kicker: "Completed run · CSAT follow-up",
      heading: "Followed up on a low CSAT response",
      desc: "Reviewed a low satisfaction score, drafted an apology and check-in, and routed it to the account owner.",
      duration: "44s",
      started: "Yesterday, 10:18 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_4a8f36",
      approval: "You · approved reply",
      outcome: "Completed",
      metrics: [
        m("1", "CSAT score", "2 / 5"),
        m("9m", "Time saved", "vs. manual follow-up"),
        m("5.9k", "Tokens used", "2 model calls"),
        m("$0.04", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "22:18:06", "Low CSAT survey received", "Ticket #4797 rated 2 / 5"),
        l("tool", "done", "22:18:11", "hubspot.tickets.get called", "Loaded conversation and resolution notes"),
        l("draft", "done", "22:18:28", "Follow-up drafted", "Apology and offer to review the fix"),
        l("approval", "done", "22:18:38", "Human approved reply", "You approved in Slack"),
        l("action", "done", "22:18:45", "Follow-up sent", "Customer and account owner notified"),
      ],
    },
    {
      key: "dispute-4794",
      title: "Billing dispute #4794",
      when: "4h ago",
      status: "done",
      kicker: "Completed run · Billing dispute",
      heading: "Triaged a billing dispute and gathered evidence",
      desc: "Collected invoices and usage records for a disputed charge and prepared the case for review.",
      duration: "1m 18s",
      started: "Yesterday, 9:30 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_3b7c19",
      approval: "You · approved credit",
      outcome: "Completed",
      metrics: [
        m("3", "Invoices checked", "Q4 billing"),
        m("18m", "Time saved", "vs. manual review"),
        m("11.4k", "Tokens used", "3 model calls"),
        m("$0.08", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "21:30:03", "Billing dispute #4794 received", "HubSpot · Northwind — Duplicate charge"),
        l("tool", "done", "21:30:09", "hubspot.tickets.get called", "Loaded invoice history"),
        l("member", "done", "21:30:28", "Support Specialist verified duplicate charge", "Two charges on Nov 28"),
        l("draft", "done", "21:31:03", "Resolved with account credit", "Draft sent for approval"),
        l("approval", "done", "21:31:16", "Human approved credit", "You confirmed the adjustment"),
      ],
    },
    {
      key: "access-4791",
      title: "Account access #4791",
      when: "5h ago",
      status: "done",
      kicker: "Completed run · Account access",
      heading: "Guided a customer through an account access issue",
      desc: "Diagnosed a locked account, verified identity steps, and sent clear recovery instructions.",
      duration: "41s",
      started: "Yesterday, 8:36 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_8e2d47",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("1", "Access issue", "Account locked"),
        m("10m", "Time saved", "vs. manual support"),
        m("5.4k", "Tokens used", "1 model call"),
        m("$0.04", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "20:36:04", "Access ticket #4791 received", "HubSpot · Contoso — Account locked"),
        l("member", "done", "20:36:12", "Support Specialist diagnosed lockout", "Multiple failed login attempts"),
        l("tool", "done", "20:36:22", "knowledge_base_search called", "Found account recovery guide"),
        l("action", "done", "20:36:38", "Recovery steps sent", "Customer notified by email"),
      ],
    },
    {
      key: "feature-4788",
      title: "Feature request #4788",
      when: "6h ago",
      status: "done",
      kicker: "Completed run · Feature request",
      heading: "Logged a feature request and linked related tickets",
      desc: "Summarized the request, tagged the product area, and linked three similar tickets.",
      duration: "36s",
      started: "Yesterday, 7:48 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_1d9c54",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("3", "Related tickets linked", "Product feedback"),
        m("7m", "Time saved", "vs. manual tagging"),
        m("4.1k", "Tokens used", "1 model call"),
        m("$0.03", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "19:48:02", "Feature request #4788 received", "HubSpot · Fabrikam — CSV export request"),
        l("member", "done", "19:48:10", "Support Specialist summarized request", "Requested bulk CSV export"),
        l("tool", "done", "19:48:20", "hubspot.tickets.search called", "Found 3 similar requests"),
        l("action", "done", "19:48:32", "Tagged and linked to product board", "Product area: Reporting"),
      ],
    },
    {
      key: "shipping-4785",
      title: "Shipping delay #4785",
      when: "7h ago",
      status: "done",
      kicker: "Completed run · Shipping delay",
      heading: "Replied to a shipping delay inquiry",
      desc: "Checked delivery status and sent the customer a revised delivery window.",
      duration: "29s",
      started: "Yesterday, 6:52 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_6f4a28",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("1", "Shipment checked", "Delayed 1 day"),
        m("6m", "Time saved", "vs. manual lookup"),
        m("3.0k", "Tokens used", "1 model call"),
        m("$0.02", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "18:52:05", "Shipping question #4785 received", "HubSpot · Tailspin — Delivery delayed"),
        l("tool", "done", "18:52:09", "hubspot.tickets.get called", "Found carrier tracking info"),
        l("member", "done", "18:52:18", "Support Specialist drafted update", "New delivery window: Thursday"),
        l("action", "done", "18:52:30", "Reply sent in HubSpot", "Customer notified by email"),
      ],
    },
    {
      key: "warranty-4782",
      title: "Warranty claim #4782",
      when: "8h ago",
      status: "done",
      kicker: "Completed run · Warranty claim",
      heading: "Triaged a warranty claim and collected proof",
      desc: "Reviewed the warranty policy and asked the customer for the purchase receipt and photos.",
      duration: "45s",
      started: "Yesterday, 6:04 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_7b2e91",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("1", "Claim triaged", "Within warranty"),
        m("9m", "Time saved", "vs. manual triage"),
        m("5.6k", "Tokens used", "2 model calls"),
        m("$0.04", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "18:04:03", "Warranty claim #4782 received", "HubSpot · Litware — Broken charger"),
        l("member", "done", "18:04:11", "Support Specialist checked warranty policy", "Eligible within 12 months"),
        l("draft", "done", "18:04:26", "Document request prepared", "Asked for receipt and photos"),
        l("action", "done", "18:04:41", "Request sent to customer", "Reply sent in HubSpot"),
      ],
    },
    {
      key: "credit-4779",
      title: "Apology & credit #4779",
      when: "10h ago",
      status: "done",
      kicker: "Completed run · Goodwill credit",
      heading: "Prepared an apology and goodwill credit",
      desc: "Drafted a recovery reply with a small acknowledgement credit for a delayed response.",
      duration: "52s",
      started: "Yesterday, 4:20 PM",
      type: "webhook",
      trigger: "Webhook · HubSpot",
      runId: "run_2e8a63",
      approval: "You · approved credit",
      outcome: "Completed",
      metrics: [
        m("1", "Recovery reply", "Goodwill credit"),
        m("11m", "Time saved", "vs. manual drafting"),
        m("6.2k", "Tokens used", "2 model calls"),
        m("$0.05", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "16:20:02", "Delayed response flagged #4779", "Ticket waited 26h for a reply"),
        l("member", "done", "16:20:12", "Support Specialist drafted apology", "Acknowledged delay and offered credit"),
        l("draft", "done", "16:20:29", "Goodwill credit proposed", "$25 account credit"),
        l("approval", "done", "16:20:41", "Human approved credit", "You confirmed in Slack"),
        l("action", "done", "16:20:50", "Reply sent in HubSpot", "Credit applied to account"),
      ],
    },
    {
      key: "vip-4776",
      title: "VIP callback #4776",
      when: "12h ago",
      status: "done",
      kicker: "Completed run · VIP callback",
      heading: "Scheduled a callback for a VIP customer",
      desc: "Read the VIP request, checked calendar availability, and offered two callback slots in Slack.",
      duration: "40s",
      started: "Yesterday, 2:12 PM",
      type: "webhook",
      trigger: "Webhook · Slack",
      runId: "run_5a4d79",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("2", "Slots offered", "Tomorrow"),
        m("8m", "Time saved", "vs. manual scheduling"),
        m("4.8k", "Tokens used", "1 model call"),
        m("$0.04", "Est. cost", "1 member run"),
      ],
      logs: [
        l("trigger", "done", "14:12:03", "VIP request in #support", "Slack · Proseware account owner"),
        l("member", "done", "14:12:14", "Support Specialist checked availability", "Two open slots tomorrow"),
        l("tool", "done", "14:12:25", "slack.message called", "Offered callback options in thread"),
        l("action", "done", "14:12:38", "Callback requested in calendar", "Owner: Support Specialist"),
      ],
    },
    {
      key: "backlog-4773",
      title: "Backlog sweep #4773",
      when: "16h ago",
      status: "done",
      kicker: "Completed run · Backlog sweep",
      heading: "Swept the weekend backlog for stale tickets",
      desc: "Checked unanswered tickets from the weekend and flagged the oldest five for review.",
      duration: "1m 02s",
      started: "Yesterday, 10:05 AM",
      type: "scheduled",
      trigger: "Scheduled · Monday 10:00",
      runId: "run_9c1b35",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("31", "Tickets reviewed", "Weekend backlog"),
        m("2h", "Time saved", "vs. manual sweep"),
        m("15.7k", "Tokens used", "3 model calls"),
        m("$0.11", "Est. cost", "1 member run"),
      ],
      logs: [
        l("schedule", "done", "10:05:00", "Backlog sweep started", "Monday 10:00 · triggered from scheduler"),
        l("tool", "done", "10:05:05", "hubspot.tickets.search called", "Fetched 31 unanswered tickets"),
        l("member", "done", "10:05:31", "Support Specialist prioritized stale tickets", "Flagged 5 oldest conversations"),
        l("action", "done", "10:05:58", "Summary posted to #support-ops", "5 tickets need human review"),
      ],
    },
    {
      key: "handoff-4770",
      title: "Daily handoff summary",
      when: "20h ago",
      status: "done",
      kicker: "Completed run · Daily handoff",
      heading: "Compiled the daily support handoff",
      desc: "Summarized solved tickets, open risks, and tomorrow's priorities for the next shift.",
      duration: "1m 10s",
      started: "Yesterday, 6:12 AM",
      type: "scheduled",
      trigger: "Scheduled · Daily 6:00",
      runId: "run_4d7f29",
      approval: "You · not required",
      outcome: "Completed",
      metrics: [
        m("18", "Tickets summarized", "Solved today"),
        m("25m", "Time saved", "vs. manual handoff"),
        m("13.2k", "Tokens used", "3 model calls"),
        m("$0.09", "Est. cost", "1 member run"),
      ],
      logs: [
        l("schedule", "done", "06:12:00", "Daily handoff started", "Daily 6:00 · triggered from scheduler"),
        l("tool", "done", "06:12:04", "hubspot.tickets.search called", "Loaded tickets updated in last 24h"),
        l("member", "done", "06:12:26", "Support Specialist summarized day", "Solved work, open risks, next priorities"),
        l("action", "done", "06:12:55", "Handoff posted to #support", "Next shift notified in Slack"),
      ],
    },
  ];

  function tabHtml(run, index) {
    const status = STATUS[run.status] || STATUS.done;
    const active = index === 0;
    return `<button
      type="button"
      role="tab"
      class="lander-exe-tab${active ? " is-active" : ""}"
      id="lander-exe-tab-${run.key}"
      aria-selected="${active ? "true" : "false"}"
      aria-controls="lander-exe-${run.key}"
      tabindex="${active ? "0" : "-1"}"
      data-lander-exe-tab="${run.key}"
      data-lander-exe-type="${run.type}"
    >
      <span class="lander-exe-tab-icon is-${run.status}" aria-hidden="true">${status.icon}</span>
      <span class="lander-exe-tab-copy">
        <strong>${escapeHtml(run.title)}</strong>
        <span>${escapeHtml(MEMBER.name)} · ${escapeHtml(run.when)}</span>
        <em class="lander-exe-tab-type is-${run.type}">${escapeHtml(RUN_TYPES[run.type].label)}</em>
      </span>
    </button>`;
  }

  function paneHtml(run, index) {
    const status = STATUS[run.status] || STATUS.done;
    const hidden = index === 0 ? "" : " hidden";
    const metrics = run.metrics
      .map(
        (metric) => `<div class="lander-exe-metric">
        <strong>${escapeHtml(metric.value)}</strong>
        <span class="lander-exe-metric-label">${escapeHtml(metric.label)}</span>
        <span class="lander-exe-metric-sub">${escapeHtml(metric.sub)}</span>
      </div>`,
      )
      .join("");
    const logs = run.logs
      .map(
        (entry) => `<li class="lander-exe-log is-${entry.type}">
        <time class="lander-exe-log-time">${escapeHtml(entry.time)}</time>
        <span class="lander-exe-log-dot" aria-hidden="true"></span>
        <div class="lander-exe-log-copy">
          <div class="lander-exe-log-top">
            <span class="lander-exe-log-kind">${escapeHtml(LOG_KIND[entry.type] || entry.type)}</span>
            <span class="lander-exe-log-state is-${entry.state}">${escapeHtml(LOG_STATE[entry.state] || entry.state)}</span>
          </div>
          <strong class="lander-exe-log-title">${escapeHtml(entry.title)}</strong>
          <span class="lander-exe-log-detail">${escapeHtml(entry.detail)}</span>
        </div>
      </li>`,
      )
      .join("");
    return `<div
      class="lander-exe-pane"
      id="lander-exe-${run.key}"
      role="tabpanel"
      aria-labelledby="lander-exe-tab-${run.key}"
      data-lander-exe-panel="${run.key}"
      data-lander-exe-type="${run.type}"${hidden}
    >
      <header class="lander-exe-head">
        <div class="lander-exe-head-copy">
          <span class="lander-exe-kicker">${escapeHtml(run.kicker)}</span>
          <strong class="lander-exe-title">${escapeHtml(run.heading)}</strong>
          <p class="lander-exe-desc">${escapeHtml(run.desc)}</p>
          <div class="lander-exe-meta-row">
            <span class="lander-exe-member"><i aria-hidden="true">${escapeHtml(MEMBER.initials)}</i>${escapeHtml(MEMBER.name)}</span>
            <span class="lander-exe-meta">${escapeHtml(run.when)}</span>
            <span class="lander-exe-meta">${escapeHtml(run.duration)}</span>
          </div>
        </div>
        <div class="lander-exe-head-tags">
          <span class="lander-exe-type-badge is-${run.type}">${escapeHtml(RUN_TYPES[run.type].label)}</span>
          <span class="lander-exe-status is-${run.status}"><i aria-hidden="true"></i>${escapeHtml(status.label)}</span>
        </div>
      </header>

      <div class="lander-exe-analytics" role="group" aria-label="Run analytics">
        ${metrics}
      </div>

      <div class="lander-exe-body">
        <section class="lander-exe-logs" aria-label="Run logs">
          <header class="lander-exe-block-head">
            <h5>Run logs</h5>
            <span class="lander-exe-block-count">${run.logs.length} events</span>
          </header>
          <ol class="lander-exe-log-list">
            ${logs}
          </ol>
        </section>

        <aside class="lander-exe-details" aria-label="Run details">
          <header class="lander-exe-block-head">
            <h5>Run details</h5>
          </header>
          <dl class="lander-exe-fact-list">
            <div class="lander-exe-fact"><dt>Trigger type</dt><dd><span class="lander-exe-type-badge is-${run.type}">${escapeHtml(RUN_TYPES[run.type].label)}</span></dd></div>
            <div class="lander-exe-fact"><dt>Trigger</dt><dd>${escapeHtml(run.trigger)}</dd></div>
            <div class="lander-exe-fact"><dt>Started</dt><dd>${escapeHtml(run.started)}</dd></div>
            <div class="lander-exe-fact"><dt>Duration</dt><dd>${escapeHtml(run.duration)}</dd></div>
            <div class="lander-exe-fact"><dt>Run ID</dt><dd>${escapeHtml(run.runId)}</dd></div>
            <div class="lander-exe-fact"><dt>Approval</dt><dd>${escapeHtml(run.approval)}</dd></div>
            <div class="lander-exe-fact"><dt>Outcome</dt><dd>${escapeHtml(run.outcome)}</dd></div>
          </dl>
        </aside>
      </div>
    </div>`;
  }

  list.innerHTML = RUNS.map(tabHtml).join("");
  detail.innerHTML = RUNS.map(paneHtml).join("");
})();
