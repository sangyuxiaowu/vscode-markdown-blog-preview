import * as assert from "assert";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { BlogView } from "../../BlogPreviewWebview";

suite("Front matter writes", () => {
    const preview: BlogView = Object.create(BlogView.prototype);

    test("preserves comments, line endings, BOM and article content when updating metadata", () => {
        const content = "\uFEFF---\r\n# article comment\r\ntitle: \"Example\" # title comment\r\n" +
            "mdbp:\r\n  # custom comment\r\n  custom: value\r\n  wxDraftMediaId: old # draft comment\r\n" +
            "---\r\n\r\n# Body\r\nText\r\n";
        const parsed = preview.parseMarkdownWithFrontMatter(content);
        const next = preview.setWxDraftMediaId(parsed.frontMatter, "new-id");
        const result = preview.updateMarkdownFrontMatter(content, next);
        assert.ok(result.startsWith("\uFEFF---\r\n# article comment\r\ntitle: \"Example\" # title comment\r\n"));
        assert.ok(result.includes("  # custom comment\r\n  custom: value\r\n"));
        assert.ok(result.includes("  wxDraftMediaId: new-id # draft comment\r\n"));
        assert.ok(result.endsWith("---\r\n\r\n# Body\r\nText\r\n"));
        assert.ok(!/(?<!\r)\n/.test(result));
    });

    test("adds metadata without treating later horizontal rules as front matter", () => {
        const content = "\uFEFF# Article\n\n---\n\nText";
        const result = preview.updateMarkdownFrontMatter(content, { mdbp: { wxDraftMediaId: "id" } });
        assert.ok(result.startsWith("\uFEFF---\n"));
        assert.ok(result.endsWith(`---\n\n${content.slice(1)}`));
        assert.strictEqual(preview.parseMarkdownWithFrontMatter(result).frontMatter.mdbp instanceof Object, true);
    });

    test("preserves existing image mappings and comments while adding an upload", () => {
        const content = "---\ntitle: Test\nmdbp:\n  imageHosts:\n    host:\n      images:\n" +
            "        old.png: https://example.com/old.png # old image\n---\n![new](new.png)";
        const parsed = preview.parseMarkdownWithFrontMatter(content);
        const next = preview.applyUploadedMappingsToFrontMatter(parsed.frontMatter, "host", [
            { localPath: "new.png", imageUrl: "https://example.com/new.png" }
        ], "");
        const result = preview.updateMarkdownFrontMatter(content, next);
        assert.ok(result.includes("old.png: https://example.com/old.png # old image"));
        assert.ok(result.includes("new.png: https://example.com/new.png"));
        assert.ok(result.endsWith("---\n![new](new.png)"));
    });

    test("rejects malformed or incompatible front matter rather than overwriting it", () => {
        for (const content of [
            "---\ntitle: [\n---\nBody",
            "---\ntitle: Example\nBody",
            "---\n- entry\n---\nBody",
            "---\nmdbp: custom\n---\nBody",
            "---\nmdbp:\n  imageHosts: custom\n---\nBody",
            "---\nmdbp: &shared {}\nother: *shared\n---\nBody"
        ]) {
            assert.throws(() => preview.prepareFrontMatterForWrite(content, [["mdbp", "imageHosts"]]));
        }
        assert.doesNotThrow(() => preview.prepareFrontMatterForWrite("---\n---\nBody", [["mdbp"]]));
    });

    test("reports the remote draft ID if the document changes during upload", async () => {
        let content = "---\ntitle: Test\n---\nBody";
        const messages: string[] = [];
        const instance: BlogView = Object.create(BlogView.prototype);
        Object.assign(instance, {
            selectedImageHostId: "host",
            getImageHostSettings: () => ({ enabled: true, apiUrl: "https://example.com", token: "token" }),
            getPreviewDocument: () => ({ getText: () => content }),
            buildWxDraftArticle: () => ({}),
            addWxDraft: async () => {
                content += "\nUser edit";
                return "draft-id";
            },
            showMessage: (message: string) => messages.push(message),
            view: { webview: { postMessage: () => {} } }
        });
        await instance.publishWxDraft("<p>Body</p>");
        assert.ok(content.endsWith("User edit"));
        assert.ok(messages.some((message) => message.includes("draft-id") && message.includes("已修改")));
    });

    test("writes only an unchanged document and surfaces rejected editor edits", async () => {
        const document = await vscode.workspace.openTextDocument({ language: "markdown", content: "Before" });
        await assert.rejects(preview.replaceDocumentContent(document, "After", "Older"), /已修改/);
        assert.strictEqual(document.getText(), "Before");
        const missing = new Proxy(document, {
            get(target, property) {
                if (property === "uri") {
                    return vscode.Uri.file(path.join(os.tmpdir(), `mdbp-missing-${Date.now()}`, "missing.md"));
                }
                return Reflect.get(target, property, target);
            }
        });
        await assert.rejects(preview.replaceDocumentContent(missing, "After", "Before"), /拒绝写入/);
        assert.strictEqual(document.getText(), "Before");
        await preview.replaceDocumentContent(document, "After", "Before");
        assert.strictEqual(document.getText(), "After");
    });
});
