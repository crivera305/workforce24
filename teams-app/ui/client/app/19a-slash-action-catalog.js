// 19a-slash-action-catalog.js — Action metadata shared by the slash menu and the member prompt picker.
const MEMBER_SLASH_ACTION_OVERRIDES = {
  "twilio.sms.send": {
    label: "Send SMS",
    description: "Send a text message from the connected Twilio number",
    prompt: "Send an SMS with Twilio to ",
  },
  "twilio.sms.list-recent": {
    label: "List recent messages",
    description: "Show recent inbound and outbound SMS messages",
    prompt: "List my recent Twilio messages.",
  },
  "twilio.call.place": {
    label: "Place voice call",
    description: "Call a number and speak a message aloud",
    prompt: "Place a Twilio voice call to ",
  },
  "twilio.number.list": {
    label: "List phone numbers",
    description: "Show phone numbers on the Twilio account",
    prompt: "List our Twilio phone numbers.",
  },
  "twilio.number": {
    label: "Phone numbers",
    description: "View numbers on the Twilio account",
    prompt: "List our Twilio phone numbers.",
  },
  "twilio.sms": {
    label: "SMS",
    description: "Send and list Twilio SMS messages",
    prompt: "List my recent Twilio messages.",
  },
  "twilio.call": {
    label: "Voice calls",
    description: "Place and review Twilio voice calls",
    prompt: "Place a Twilio voice call to ",
  },
  "elevenlabs.agent.list": {
    label: "List voice agents",
    description: "Show the ElevenLabs voice agents on this account",
    prompt: "List the ElevenLabs voice agents.",
  },
  "elevenlabs.agent.get": {
    label: "Get voice agent details",
    description: "Inspect one ElevenLabs voice agent",
    prompt: "Show details for the ElevenLabs voice agent named ",
  },
  "elevenlabs.call.start-outbound": {
    label: "Start outbound voice call",
    description: "Call a number with an ElevenLabs voice agent",
    prompt: "Start an ElevenLabs outbound voice call to ",
  },
  "elevenlabs.call.inspect-transcript": {
    label: "Inspect call transcript",
    description: "Read the transcript for an ElevenLabs call",
    prompt: "Show the transcript for ElevenLabs call ",
  },
  "elevenlabs.speech.synthesize": {
    label: "Synthesize speech",
    description: "Convert text to speech with ElevenLabs",
    prompt: "Use ElevenLabs to synthesize speech saying: ",
  },
  "elevenlabs.agent": {
    label: "Voice agents",
    description: "View ElevenLabs voice agents",
    prompt: "List the ElevenLabs voice agents.",
  },
  "elevenlabs.voice": {
    label: "Voices",
    description: "Browse available ElevenLabs voices",
    prompt: "List the available ElevenLabs voices.",
  },
  "elevenlabs.call": {
    label: "Voice calls",
    description: "Place and inspect ElevenLabs calls",
    prompt: "List recent ElevenLabs calls.",
  },
  "elevenlabs.speech": {
    label: "Text to speech",
    description: "Turn text into audio with ElevenLabs",
    prompt: "Use ElevenLabs to synthesize speech saying: ",
  },
  "slack.message.send-channel": {
    label: "Send channel message",
    description: "Post a message in a Slack channel",
    prompt: "Send a Slack message to ",
  },
  "slack.message.send-direct": {
    label: "Send direct message",
    description: "Message a teammate directly in Slack",
    prompt: "Send a Slack direct message to ",
  },
  "slack.user.lookup": {
    label: "Look up user",
    description: "Find a Slack user by name or email",
    prompt: "Look up the Slack user ",
  },
  "slack.user.list": {
    label: "List users",
    description: "Show members of the Slack workspace",
    prompt: "List the Slack users in this workspace.",
  },
  "slack.user.check-presence": {
    label: "Check user presence",
    description: "See whether a teammate is active in Slack",
    prompt: "Check the Slack presence of ",
  },
  "slack.channel.list": {
    label: "List channels",
    description: "Show the Slack channels on this workspace",
    prompt: "List the Slack channels.",
  },
  "slack.message.post-intake-summary": {
    label: "Post intake summary",
    description: "Share an intake summary in Slack",
    prompt: "Post an intake summary to Slack.",
  },
  "slack.message.open-incident-thread": {
    label: "Open incident thread",
    description: "Start an incident thread in Slack",
    prompt: "Open a Slack incident thread for ",
  },
  "slack.workflow.page-oncall": {
    label: "Page on-call",
    description: "Page the on-call engineer in Slack",
    prompt: "Page the on-call engineer in Slack.",
  },
  "slack.message": {
    label: "Send message",
    description: "Post a message in Slack",
    prompt: "Send a Slack message to ",
  },
  "slack.user": {
    label: "List users",
    description: "Show Slack workspace members",
    prompt: "List the Slack users in this workspace.",
  },
  "slack.channel": {
    label: "List channels",
    description: "Show Slack channels on this workspace",
    prompt: "List the Slack channels.",
  },
  "slack.reaction": {
    label: "Add reaction",
    description: "React to a Slack message",
    prompt: "Add a reaction to the Slack message in ",
  },
  "slack.canvas": {
    label: "Canvas",
    description: "Create or update a Slack canvas",
    prompt: "Create a Slack canvas for ",
  },
  "slack.workflow": {
    label: "Slack workflows",
    description: "List or trigger Slack workflows",
    prompt: "List the Slack workflows available.",
  },
  "hubspot.contact.find-or-create": {
    label: "Find or create contact",
    description: "Look up or add a HubSpot contact",
    prompt: "Find or create a HubSpot contact for ",
  },
  "hubspot.deal.update-stage": {
    label: "Update deal stage",
    description: "Move a HubSpot deal to another stage",
    prompt: "Update the HubSpot deal stage for ",
  },
  "hubspot.ticket.open": {
    label: "Open support ticket",
    description: "Create a HubSpot support ticket",
    prompt: "Open a HubSpot support ticket for ",
  },
  "hubspot.note.log-activity": {
    label: "Log activity note",
    description: "Attach a note to a HubSpot record",
    prompt: "Log a HubSpot activity note on ",
  },
  "hubspot.contact": {
    label: "Contacts",
    description: "Find and manage HubSpot contacts",
    prompt: "Find or create a HubSpot contact for ",
  },
  "hubspot.deal": {
    label: "Deals",
    description: "Review and update HubSpot deals",
    prompt: "Show my open HubSpot deals.",
  },
  "hubspot.ticket": {
    label: "Tickets",
    description: "Open and manage HubSpot tickets",
    prompt: "Open a HubSpot support ticket for ",
  },
  "hubspot.note": {
    label: "Notes",
    description: "Log notes on HubSpot records",
    prompt: "Log a HubSpot activity note on ",
  },
  "notion.search.query": {
    label: "Search knowledge",
    description: "Search Notion pages and databases",
    prompt: "Search Notion for ",
  },
  "notion.page.read": {
    label: "Read page",
    description: "Open and read a Notion page",
    prompt: "Read the Notion page ",
  },
  "notion.page.capture": {
    label: "Capture knowledge",
    description: "Save a learning to Notion team memory",
    prompt: "Save this to Notion team memory: ",
  },
  "notion.page.update": {
    label: "Update knowledge page",
    description: "Edit an existing Notion knowledge page",
    prompt: "Update a Notion knowledge page: ",
  },
  "notion.search": {
    label: "Search",
    description: "Search Notion pages and databases",
    prompt: "Search Notion for ",
  },
  "notion.page": {
    label: "Read pages",
    description: "Read Notion pages",
    prompt: "Read the Notion page ",
  },
  "notion.database": {
    label: "Databases",
    description: "Query Notion databases",
    prompt: "List the Notion databases I can access.",
  },
  "github.repo.read": {
    label: "Read codebase",
    description: "Read code from a GitHub repository",
    prompt: "Read the GitHub repository ",
  },
  "github.file.search": {
    label: "Search code",
    description: "Search across a GitHub repository",
    prompt: "Search the GitHub repository for ",
  },
  "github.pull-request.inspect": {
    label: "Inspect pull request",
    description: "Review a GitHub pull request",
    prompt: "Inspect GitHub pull request ",
  },
  "github.pull-request.open": {
    label: "Open pull request",
    description: "Create a new GitHub pull request",
    prompt: "Open a GitHub pull request for ",
  },
  "github.repo": {
    label: "Repositories",
    description: "Inspect GitHub repositories",
    prompt: "List the GitHub repositories I can access.",
  },
  "github.file": {
    label: "Repository files",
    description: "Read and search repository files",
    prompt: "Search the GitHub repository for ",
  },
  "github.pull-request": {
    label: "Pull requests",
    description: "Inspect and open GitHub pull requests",
    prompt: "Inspect GitHub pull request ",
  },
  "github.issue": {
    label: "Issues",
    description: "List and manage GitHub issues",
    prompt: "List open GitHub issues for ",
  },
  "ftp.file.list": {
    label: "List remote files",
    description: "Show files on the connected FTP server",
    prompt: "List the files on the FTP server.",
  },
  "ftp.file.download": {
    label: "Download remote file",
    description: "Pull a file from the FTP server into the workspace",
    prompt: "Download the FTP file ",
  },
  "ftp.file.upload": {
    label: "Upload file",
    description: "Send a workspace file to the FTP server",
    prompt: "Upload a file to the FTP server: ",
  },
  "ftp.file": {
    label: "List files",
    description: "Show files on the FTP server",
    prompt: "List the files on the FTP server.",
  },
};

const MEMBER_SLASH_WORKSPACE_ACTIONS = [
  {
    id: "workspace.inspect-files",
    label: "Inspect workspace files",
    description: "List files and folders in this member's workspace",
    prompt: "List the files in your workspace and summarize what you find.",
    iconSvg:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  },
  {
    id: "workspace.read-file",
    label: "Read a workspace file",
    description: "Open and review a file from the workspace",
    prompt: "Read the workspace file ",
    iconSvg:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a1 1 0 0 0-1 1v18a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7z"/><path d="M14 2v5h5M8 13h8M8 17h5"/></svg>',
  },
  {
    id: "workspace.write-file",
    label: "Create or update a file",
    description: "Write a file in the member workspace",
    prompt: "Create a workspace file named ",
    iconSvg:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  },
  {
    id: "workspace.run-command",
    label: "Run a workspace command",
    description: "Execute a shell command in the workspace",
    prompt: "Run this command in your workspace: ",
    iconSvg:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l6-5-6-5"/><path d="M12 19h8"/></svg>',
  },
];
