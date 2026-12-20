import { defineEval } from "@grok/agent-sdk/evals";

export default defineEval({
  tags: ["smoke"],
  description: "list_members returns the seeded support specialist.",
  async test(t) {
    await t.send("List the AI members in this team using list_members.");
    t.succeeded();
    t.calledTool("list_members");
  },
});
