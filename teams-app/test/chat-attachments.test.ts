import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  buildHarnessImagesForAttachments,
  detectChatImageMime,
  formatChatAttachmentPromptContext,
  MAX_CHAT_ATTACHMENT_BYTES,
  normalizeChatAttachments,
  saveChatImageAttachment,
} from "../bot/lib/chat-attachments.js";
import { memberWorkspaceDir, projectRoot, withTeam } from "../bot/lib/paths.js";
import { createMember } from "../bot/lib/team.js";
import { readClientAsset } from "../ui/client-source.js";
import {
  createMaterializedTempTeam,
  removeTempTeam,
} from "./temp-team.js";

const TEAM = createMaterializedTempTeam("chat-attachments");
const MEMBER = "attachment-tester";
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("fake-png-payload"),
]);
const JPEG_BYTES = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from("fake-jpeg-payload"),
]);

before(async () => {
  await withTeam(TEAM, async () => {
    await createMember({
      id: MEMBER,
      name: "Attachment Tester",
      description: "Tests chat image attachments.",
      provider: "cursor",
      model: "auto",
    });
  });
});

after(() => {
  removeTempTeam(TEAM);
});

function resetWorkspace(): void {
  withTeam(TEAM, () => {
    rmSync(memberWorkspaceDir(MEMBER), { recursive: true, force: true });
  });
}

function workspaceFile(relPath: string): string {
  return join(memberWorkspaceDir(MEMBER), relPath);
}

describe("chat image attachments", () => {
  it("detects supported image formats from magic bytes", () => {
    assert.equal(detectChatImageMime(PNG_BYTES), "image/png");
    assert.equal(detectChatImageMime(JPEG_BYTES), "image/jpeg");
    assert.equal(
      detectChatImageMime(Buffer.from("RIFF0000WEBPfake", "ascii")),
      "image/webp",
    );
    assert.equal(detectChatImageMime(Buffer.from("GIF89a-fake", "ascii")), "image/gif");
    assert.equal(detectChatImageMime(Buffer.from("plain text", "utf8")), null);
    assert.equal(detectChatImageMime(Buffer.alloc(0)), null);
  });

  it("saves validated uploads under chat-uploads with safe names and URLs", async () => {
    resetWorkspace();
    const saved = await withTeam(TEAM, () =>
      saveChatImageAttachment(MEMBER, {
        filename: "../../My Product Photo (final).PNG",
        buffer: PNG_BYTES,
      }),
    );
    assert.equal(saved.mime, "image/png");
    assert.equal(saved.path, "chat-uploads/My_Product_Photo_final.png");
    assert.equal(saved.name, "My Product Photo (final).PNG");
    assert.equal(saved.size, PNG_BYTES.length);
    assert.match(saved.id, /^[a-f0-9]{12}$/);
    assert.equal(
      saved.url,
      `/api/team/${TEAM}/members/${MEMBER}/workspace/file?path=${encodeURIComponent(saved.path)}&raw=1`,
    );
    await withTeam(TEAM, async () => {
      assert.equal(existsSync(workspaceFile(saved.path)), true);
      assert.deepEqual(readFileSync(workspaceFile(saved.path)), PNG_BYTES);
    });

    const duplicate = await withTeam(TEAM, () =>
      saveChatImageAttachment(MEMBER, {
        filename: "My Product Photo (final).PNG",
        buffer: PNG_BYTES,
      }),
    );
    assert.equal(duplicate.path, "chat-uploads/My_Product_Photo_final-2.png");
  });

  it("rejects empty, unsupported, and oversized uploads", async () => {
    resetWorkspace();
    await withTeam(TEAM, async () => {
      assert.throws(
        () => saveChatImageAttachment(MEMBER, { filename: "empty.png", buffer: Buffer.alloc(0) }),
        /Uploaded image is empty/,
      );
      assert.throws(
        () =>
          saveChatImageAttachment(MEMBER, {
            filename: "notes.png",
            buffer: Buffer.from("not an image", "utf8"),
          }),
        /Unsupported image file/,
      );
      assert.throws(
        () =>
          saveChatImageAttachment(MEMBER, {
            filename: "huge.png",
            buffer: Buffer.alloc(MAX_CHAT_ATTACHMENT_BYTES + 1),
          }),
        /Image is too large/,
      );
    });
  });

  it("normalizes message attachment references and rejects unsafe paths", async () => {
    resetWorkspace();
    const savedPng = await withTeam(TEAM, () =>
      saveChatImageAttachment(MEMBER, { filename: "photo.png", buffer: PNG_BYTES }),
    );
    const savedJpeg = await withTeam(TEAM, () =>
      saveChatImageAttachment(MEMBER, { filename: "portrait.jpg", buffer: JPEG_BYTES }),
    );
    withTeam(TEAM, () => {
      writeFileSync(workspaceFile("notes.txt"), "plain text", "utf8");
    });

    await withTeam(TEAM, async () => {
      const normalized = normalizeChatAttachments(MEMBER, [
        { path: savedPng.path, name: "Original Shot" },
        savedJpeg.path,
        savedPng.path,
      ]);
      assert.equal(normalized.length, 2);
      assert.deepEqual(
        normalized.map((att) => ({ name: att.name, path: att.path, mime: att.mime, size: att.size })),
        [
          { name: "Original Shot", path: savedPng.path, mime: "image/png", size: PNG_BYTES.length },
          { name: "portrait.jpg", path: savedJpeg.path, mime: "image/jpeg", size: JPEG_BYTES.length },
        ],
      );

      assert.throws(
        () => normalizeChatAttachments(MEMBER, ["../outside.png"]),
        /Invalid attachment path/,
      );
      assert.throws(
        () => normalizeChatAttachments(MEMBER, ["/etc/passwd"]),
        /workspace-relative/,
      );
      assert.throws(
        () => normalizeChatAttachments(MEMBER, ["chat-uploads/missing.png"]),
        /not found in the member workspace/,
      );
      assert.throws(
        () => normalizeChatAttachments(MEMBER, ["notes.txt"]),
        /not a supported image/,
      );
      assert.throws(
        () =>
          normalizeChatAttachments(
            MEMBER,
            Array.from({ length: 5 }, () => savedPng.path),
          ),
        /up to 4 images/,
      );
      assert.deepEqual(normalizeChatAttachments(MEMBER, undefined), []);
    });
  });

  it("formats prompt context and builds native harness image payloads", async () => {
    resetWorkspace();
    const saved = await withTeam(TEAM, () =>
      saveChatImageAttachment(MEMBER, {
        filename: "reference.png",
        buffer: PNG_BYTES,
      }),
    );
    await withTeam(TEAM, async () => {
      const attachments = normalizeChatAttachments(MEMBER, [{ path: saved.path }]);
      const context = formatChatAttachmentPromptContext(attachments);
      assert.match(context, /\[Image attachments\]/);
      assert.match(context, /chat-uploads\/reference\.png/);
      assert.match(context, /openai_generate_image/);
      assert.match(context, /reference_images/);

      const images = buildHarnessImagesForAttachments(MEMBER, attachments);
      assert.deepEqual(images, [
        {
          data: PNG_BYTES.toString("base64"),
          mimeType: "image/png",
        },
      ]);
    });
  });

  it("ships chat composer upload controls, rendering, and styles", () => {
    const page = readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
    assert.match(page, /id="mw-hero-attach-btn"/);
    assert.match(page, /id="mw-hero-file-input"/);
    assert.match(page, /id="mw-hero-attachments"/);
    assert.match(page, /id="chat-attach-btn"/);
    assert.match(page, /id="chat-file-input"/);
    assert.match(page, /id="chat-attachments"/);

    const app = readClientAsset("app.js").text;
    assert.match(app, /wireChatComposerAttachments\("hero"\)/);
    assert.match(app, /wireChatComposerAttachments\("thread"\)/);
    assert.match(app, /chats\/attachments\?filename=/);
    assert.match(app, /renderChatMessageAttachments/);
    assert.match(app, /data-remove-pending-attachment/);
    assert.match(app, /addEventListener\("paste"/);

    const styles = readClientAsset("styles.css").text;
    assert.match(styles, /\.chat-attachment-tray\s*\{/);
    assert.match(styles, /\.chat-attachment-chip\s*\{/);
    assert.match(styles, /\.chat-msg-attachments\s*\{/);
    assert.match(styles, /\.chat-msg-attachment\s*\{/);
  });
});
