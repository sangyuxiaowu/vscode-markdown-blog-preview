import * as assert from "assert";
import * as vscode from "vscode";
import { BlogView } from "../../BlogPreviewWebview";
import { getImageHostSecretKey, resolveImageHostToken } from "../../imageHostCredentials";

suite("Image host credentials", () => {
    test("prefers secure storage per service and falls back to legacy configuration", async () => {
        const values = new Map<string, string>();
        const events = new vscode.EventEmitter<vscode.SecretStorageChangeEvent>();
        const secrets: vscode.SecretStorage = {
            onDidChange: events.event,
            get: async (key) => values.get(key),
            store: async (key, value) => { values.set(key, value); },
            delete: async (key) => { values.delete(key); },
            keys: async () => [...values.keys()]
        };
        try {
            const first = "https://first.example";
            const second = "https://second.example";
            await secrets.store(getImageHostSecretKey(first), " secure-token ");
            assert.strictEqual(await resolveImageHostToken(secrets, first, "legacy-token"), "secure-token");
            assert.strictEqual(await resolveImageHostToken(secrets, second, "legacy-token"), "legacy-token");
            await secrets.delete(getImageHostSecretKey(first));
            assert.strictEqual(await resolveImageHostToken(secrets, first, "legacy-token"), "legacy-token");
            assert.notStrictEqual(getImageHostSecretKey(first), getImageHostSecretKey(second));
        } finally {
            events.dispose();
        }
    });

    test("does not conceal a failed secure storage read", async () => {
        const events = new vscode.EventEmitter<vscode.SecretStorageChangeEvent>();
        const secrets: vscode.SecretStorage = {
            onDidChange: events.event,
            get: async () => { throw new Error("storage unavailable"); },
            store: async () => {},
            delete: async () => {},
            keys: async () => []
        };
        try {
            await assert.rejects(resolveImageHostToken(secrets, "https://example.com", "legacy-token"), /storage unavailable/);
        } finally {
            events.dispose();
        }
    });

    test("ignores outdated image host responses after a settings change", async () => {
        const preview: BlogView = Object.create(BlogView.prototype);
        let resolveFirst: ((value: { apiUrl: string; token: string; enabled: boolean }) => void) | undefined;
        const first = new Promise<{ apiUrl: string; token: string; enabled: boolean }>((resolve) => { resolveFirst = resolve; });
        let calls = 0;
        Object.assign(preview, {
            isDisposed: false,
            getImageHostSettings: () => ++calls === 1 ? first : Promise.resolve({ apiUrl: "new", token: "secret", enabled: true }),
            fetchAvailableImageHosts: async (apiUrl: string) => [{ id: apiUrl, name: apiUrl, enabled: true }],
            fetchAvailableWatermarkStyles: async () => [],
            pushImageHostState: async () => {},
            updatePreview: () => {}
        });
        const oldRefresh = preview.refreshImageHostResources();
        await preview.refreshImageHostResources();
        assert.ok(resolveFirst);
        resolveFirst({ apiUrl: "old", token: "secret", enabled: true });
        await oldRefresh;
        assert.strictEqual(preview.availableImageHosts[0].id, "new");
    });

    test("never sends the resolved token to the webview", async () => {
        const preview: BlogView = Object.create(BlogView.prototype);
        const messages: unknown[] = [];
        Object.assign(preview, {
            isDisposed: false,
            selectedImageHostId: "host",
            selectedWatermarkStyleId: "",
            availableImageHosts: [{ id: "host", name: "Host", enabled: true }],
            availableWatermarkStyles: [],
            getImageHostSettings: async () => ({ apiUrl: "https://example.com", token: "secret-token", enabled: true }),
            view: { webview: { postMessage: (message: unknown) => messages.push(message) } }
        });
        await preview.pushImageHostState();
        assert.strictEqual(messages.length, 1);
        assert.ok(!JSON.stringify(messages).includes("secret-token"));
    });

    test("reports storage failure instead of starting an upload", async () => {
        const preview: BlogView = Object.create(BlogView.prototype);
        const notices: string[] = [];
        const messages: Array<{ success?: boolean }> = [];
        Object.assign(preview, {
            availableWatermarkStyles: [],
            getImageHostSettings: async () => { throw new Error("storage unavailable"); },
            showMessage: (message: string) => notices.push(message),
            view: { webview: { postMessage: (message: { success?: boolean }) => messages.push(message) } }
        });
        await preview.uploadImagesToImageHost("host", "");
        assert.ok(notices.some((message) => message.includes("安全存储")));
        assert.strictEqual(messages[messages.length - 1].success, false);
    });
});
