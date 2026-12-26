import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";
import { BlogView } from "../../BlogPreviewWebview";

suite("Preview controls", () => {
    test("follow live theme colors without VS Code internal resources", async function () {
        this.timeout(20000);
        const root = path.resolve(__dirname, "../../..");
        const panel = vscode.window.createWebviewPanel("themeTest", "Theme Test", vscode.ViewColumn.Beside, {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.file(root)]
        });
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, { context: { extensionPath: root }, view: panel });

        try {
            const result = new Promise<{
                initial: string; expected: string; select: string; button: string;
                inlineScriptExecuted: boolean; inlineHandlerExecuted: boolean;
                inlineHandlerBlocked: boolean; localImageLoaded: boolean; dataImageLoaded: boolean;
            }>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error("主题检查超时")), 10000);
                panel.webview.onDidReceiveMessage((message: { command: string; data: {
                    initial: string; expected: string; select: string; button: string;
                    inlineScriptExecuted: boolean; inlineHandlerExecuted: boolean;
                    inlineHandlerBlocked: boolean; localImageLoaded: boolean; dataImageLoaded: boolean;
                } }) => {
                    if (message.command === "themeProbe") {
                        clearTimeout(timer);
                        resolve(message.data);
                    }
                });
            });
            preview.initializeWebviewHtml();
            const probe = panel.webview.asWebviewUri(vscode.Uri.file(path.join(root, "src", "test", "fixtures", "preview-security-probe.js")));
            const localImage = panel.webview.asWebviewUri(vscode.Uri.file(path.join(root, "icon", "logo.png")));
            panel.webview.html = panel.webview.html.replace("</head>",
                `<script>window.inlineScriptExecuted = true;</script><script defer src="${probe}" data-local-image="${localImage}"></script></head>`);
            const colors = await result;
            assert.strictEqual(colors.initial, colors.expected);
            assert.notStrictEqual(colors.initial, "rgba(0, 0, 0, 0)");
            assert.strictEqual(colors.select, "rgb(18, 52, 86)");
            assert.strictEqual(colors.button, "rgb(101, 67, 33)");
            assert.strictEqual(colors.inlineScriptExecuted, false);
            assert.strictEqual(colors.inlineHandlerExecuted, false);
            assert.strictEqual(colors.inlineHandlerBlocked, true);
            assert.strictEqual(colors.localImageLoaded, true);
            assert.strictEqual(colors.dataImageLoaded, true);
        } finally {
            panel.dispose();
        }
    });
});

suite("Preview image host state", () => {
    test("retains the saved watermark until its styles are available", async () => {
        const messages: Array<{ data: { selectedWatermarkStyleId: string } }> = [];
        const updates: Array<[string, string]> = [];
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, {
            selectedImageHostId: "host",
            selectedWatermarkStyleId: "watermark",
            availableImageHosts: [{ id: "host", name: "Host", enabled: true }],
            availableWatermarkStyles: [],
            context: { workspaceState: { update: (key: string, value: string) => {
                updates.push([key, value]);
                return Promise.resolve();
            } } },
            view: { webview: { postMessage: (message: { data: { selectedWatermarkStyleId: string } }) => {
                messages.push(message);
            } } },
            getImageHostSettings: () => ({ enabled: true })
        });

        suite("Preview scroll synchronization", () => {
            test("scrolls the previewed editor even when another editor has focus", async function () {
                this.timeout(10000);
                const document = await vscode.workspace.openTextDocument({
                    language: "markdown",
                    content: Array.from({ length: 200 }, (_, index) => `Line ${index + 1}`).join("\n")
                });
                const editor = await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
                const otherDocument = await vscode.workspace.openTextDocument({ language: "plaintext", content: "other" });
                await vscode.window.showTextDocument(otherDocument, vscode.ViewColumn.Two);

                const preview: BlogView = Object.create(BlogView.prototype);
                preview.currentEditingFilePath = document.fileName;
                preview.isApplyingWebviewScroll = false;
                const initialRange = editor.visibleRanges[0];
                const expectedLine = Math.round((document.lineCount - 1 - (initialRange.end.line - initialRange.start.line)) * 0.5);
                preview.scrollEdit(0.5);

                const deadline = Date.now() + 3000;
                while (Date.now() < deadline) {
                    if (Math.abs(editor.visibleRanges[0].start.line - expectedLine) <= 6) {
                        break;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 50));
                }
                const range = editor.visibleRanges[0];
                assert.ok(Math.abs(range.start.line - expectedLine) <= 6, `start=${range.start.line}, expected=${expectedLine}`);
                assert.strictEqual(vscode.window.activeTextEditor?.document, otherDocument);
            });
        });

        await preview.pushImageHostState();
        assert.strictEqual(preview.selectedWatermarkStyleId, "watermark");
        assert.strictEqual(messages[messages.length - 1]?.data.selectedWatermarkStyleId, "");
        assert.deepStrictEqual(updates, []);

        preview.availableWatermarkStyles = [{ id: "watermark", name: "Watermark" }];
        await preview.pushImageHostState();
        assert.strictEqual(messages[messages.length - 1]?.data.selectedWatermarkStyleId, "watermark");

        preview.persistSelectedWatermarkStyle("");
        await preview.pushImageHostState();
        assert.deepStrictEqual(updates, [["mdbp.selectedWatermarkStyleId", ""]]);
        assert.strictEqual(messages[messages.length - 1]?.data.selectedWatermarkStyleId, "");
    });
});
