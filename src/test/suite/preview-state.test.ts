import * as assert from "assert";
import * as vscode from "vscode";
import { BlogView } from "../../BlogPreviewWebview";

suite("Preview image host state", () => {
    test("retains the saved watermark until its styles are available", () => {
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

        preview.pushImageHostState();
        assert.strictEqual(preview.selectedWatermarkStyleId, "watermark");
        assert.strictEqual(messages[messages.length - 1]?.data.selectedWatermarkStyleId, "");
        assert.deepStrictEqual(updates, []);

        preview.availableWatermarkStyles = [{ id: "watermark", name: "Watermark" }];
        preview.pushImageHostState();
        assert.strictEqual(messages[messages.length - 1]?.data.selectedWatermarkStyleId, "watermark");

        preview.persistSelectedWatermarkStyle("");
        assert.deepStrictEqual(updates, [["mdbp.selectedWatermarkStyleId", ""]]);
        assert.strictEqual(messages[messages.length - 1]?.data.selectedWatermarkStyleId, "");
    });
});
