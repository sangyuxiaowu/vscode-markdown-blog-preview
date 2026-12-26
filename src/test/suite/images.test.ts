import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";
import { BlogView } from "../../BlogPreviewWebview";

suite("Markdown image recognition", () => {
    test("follows rendered images including references and balanced parentheses", () => {
        const preview: BlogView = Object.create(BlogView.prototype);
        const markdown = [
            "![nested](images/a(b).png)",
            "![reference][photo]",
            '![space](<images/my logo.svg> "title")',
            '<img alt="x > y" src="images/a&amp;b.png">',
            "<IMG SRC=images/plain.png>",
            "![remote](https://example.com/image.png)",
            '<img src="//example.com/image.png">',
            "<!-- <img src='comment.png'> -->",
            "```md",
            "![code](code.png)",
            "```",
            "",
            "[photo]: images/reference.png"
        ].join("\n");
        assert.deepStrictEqual([...preview.extractLocalImageKeysFromMarkdown(markdown)], [
            "images/a(b).png",
            "images/reference.png",
            "images/my logo.svg",
            "images/a&b.png",
            "images/plain.png"
        ]);
    });

    test("uses the same decoded image keys in preview and escapes hosted URLs", () => {
        const preview: BlogView = Object.create(BlogView.prototype);
        const messages: Array<{ data: string }> = [];
        Object.assign(preview, {
            selectedCodeThemeId: "default",
            selectedImageHostId: "host",
            svgImageMode: "upload",
            svgReadErrors: new Set<string>(),
            getPreviewDocument: () => ({
                fileName: path.join(__dirname, "article.md"),
                getText: () => '![a][ref]\n\n[ref]: images/a(b).png\n\n<img src="a&amp;b.png">'
            }),
            getImageHostData: () => ({ images: {
                ["images/a(b).png"]: { imageUrl: "https://example.com/a.png?x=1&y=2" },
                ["a&b.png"]: { imageUrl: "https://example.com/b.png" }
            } }),
            pushThemeConfigs: () => {},
            pushImageHostState: () => {},
            view: { webview: {
                postMessage: (message: { data: string }) => messages.push(message),
                asWebviewUri: (uri: vscode.Uri) => uri
            } }
        });
        preview.updatePreview();
        const html = messages[messages.length - 1].data;
        assert.ok(html.includes('src="https://example.com/a.png?x=1&amp;y=2"'));
        assert.ok(html.includes('src="https://example.com/b.png"'));
    });
});
