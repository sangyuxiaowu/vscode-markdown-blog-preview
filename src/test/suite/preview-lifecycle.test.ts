import * as assert from "assert";
import * as vscode from "vscode";
import { BlogView } from "../../BlogPreviewWebview";

suite("Preview lifecycle", () => {
    test("coalesces rapid updates and does not render after disposal", async () => {
        const preview: BlogView = Object.create(BlogView.prototype);
        let renders = 0;
        Object.assign(preview, {
            isDisposed: false,
            updatePreview: () => { renders++; }
        });
        preview.schedulePreviewUpdate();
        preview.schedulePreviewUpdate();
        preview.schedulePreviewUpdate();
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.strictEqual(renders, 1);
        preview.schedulePreviewUpdate();
        preview.isDisposed = true;
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.strictEqual(renders, 1);
    });

    test("cleans up timers and rejects pending SVG work when the panel closes", async () => {
        const panel = vscode.window.createWebviewPanel("lifecycleTest", "Lifecycle Test", vscode.ViewColumn.Beside, {});
        const preview: BlogView = Object.create(BlogView.prototype);
        let renders = 0;
        let rejected = "";
        const conversionTimer = setTimeout(() => {}, 5000);
        Object.assign(preview, {
            view: panel,
            context: { secrets: { onDidChange: (_listener: unknown, _thisArg: unknown, disposables: vscode.Disposable[]) => {
                const disposable = { dispose() {} };
                disposables.push(disposable);
                return disposable;
            } } },
            isDisposed: false,
            disposables: [],
            pendingSvgConversions: new Map([["pending", {
                timer: conversionTimer,
                reject: (error: Error) => { rejected = error.message; }
            }]]),
            updatePreview: () => { renders++; }
        });
        preview.registerDisposables();
        preview.schedulePreviewUpdate();
        panel.dispose();
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.strictEqual(preview.isDisposed, true);
        assert.strictEqual(preview.pendingSvgConversions.size, 0);
        assert.match(rejected, /预览已关闭/);
        assert.strictEqual(renders, 0);
    });
});
