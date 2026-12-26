import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";
import { BlogView } from "../../BlogPreviewWebview";

suite("Inline SVG", () => {
    const root = path.resolve(__dirname, "../../..");
    const svgPath = "icon/markdown-preview-blog-theme-dark.svg";

    test("embeds local SVG only when enabled, before existing image host mappings", () => {
        const messages: Array<{ command: string; data: string }> = [];
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, {
            selectedCodeThemeId: "default",
            selectedImageHostId: "host",
            currentWorkspacePath: root,
            inlineSvg: false,
            inlineSvgReadErrors: new Set<string>(),
            getPreviewDocument: () => ({
                fileName: path.join(root, "article.md"),
                getText: () => `![description](${svgPath})`
            }),
            getImageHostData: () => ({ images: { [svgPath]: { imageUrl: "https://example.com/image.svg" } } }),
            pushThemeConfigs: () => {},
            pushImageHostState: () => {},
            view: { webview: {
                postMessage: (message: { command: string; data: string }) => messages.push(message),
                asWebviewUri: (uri: vscode.Uri) => uri
            } }
        });

        preview.updatePreview();
        assert.ok(messages[messages.length - 1].data.includes("https://example.com/image.svg"));
        preview.inlineSvg = true;
        preview.updatePreview();
        const html = messages[messages.length - 1].data;
        const encoded = html.match(/data-mdbp-inline-svg="([^"]+)"/)?.[1];
        assert.ok(encoded);
        assert.ok(Buffer.from(encoded, "base64").toString("utf8").includes("<svg"));
        assert.ok(!html.includes("https://example.com/image.svg"));
        assert.ok(html.includes('alt="description"'));
    });

    test("skips inline SVG while uploading other images, and rejects SVG covers", async () => {
        const uploaded: string[] = [];
        const messages: Array<{ command: string; data: boolean; success?: boolean }> = [];
        const notices: string[] = [];
        let content = `![svg](${svgPath})\n![png](icon/logo.png)`;
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, {
            selectedImageHostId: "host",
            availableWatermarkStyles: [],
            inlineSvg: true,
            currentWorkspacePath: root,
            getImageHostSettings: () => ({ enabled: true, apiUrl: "https://example.com", token: "token" }),
            getPreviewDocument: () => ({ fileName: path.join(root, "article.md"), getText: () => content }),
            uploadSingleImage: async (_api: string, _token: string, _host: string, file: string) => {
                uploaded.push(file);
                return { imageUrl: "https://example.com/image.png" };
            },
            replaceDocumentContent: async () => {},
            persistSelectedImageHost: () => {},
            updatePreview: () => {},
            showMessage: (message: string) => notices.push(message),
            view: { webview: { postMessage: (message: { command: string; data: boolean; success?: boolean }) => messages.push(message) } }
        });

        await preview.uploadImagesToImageHost("host", "");
        assert.deepStrictEqual(uploaded.map((file) => path.basename(file)), ["logo.png"]);
        assert.strictEqual(messages[messages.length - 1].success, true);

        preview.inlineSvg = false;
        await preview.uploadImagesToImageHost("host", "");
        assert.deepStrictEqual(uploaded.map((file) => path.basename(file)), [
            "logo.png", "markdown-preview-blog-theme-dark.svg", "logo.png"
        ]);

        content = `---\ncover: ${svgPath}\n---\n![svg](${svgPath})`;
        await preview.uploadImagesToImageHost("host", "");
        assert.strictEqual(uploaded.length, 3);
        assert.ok(notices.some((message) => message.includes("不支持 SVG 作为封面")));
        assert.strictEqual(messages[messages.length - 1].success, false);

        await preview.publishWxDraft("<p>content</p>");
        assert.ok(notices[notices.length - 1].includes("不支持 SVG 作为封面"));
    });

    test("recognizes SVG paths containing spaces when deciding what to upload", () => {
        const preview: BlogView = Object.create(BlogView.prototype);
        const paths = preview.extractLocalImageKeysFromMarkdown('![svg](<images/my logo.svg> "title")');
        assert.deepStrictEqual([...paths], ["images/my logo.svg"]);
    });
});
