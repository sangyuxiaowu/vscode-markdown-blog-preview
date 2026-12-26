import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { BlogView } from "../../BlogPreviewWebview";

suite("Accent color settings", () => {
    test("persists valid color settings and rejects malformed values", () => {
        const updates: Array<[string, unknown]> = [];
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, {
            context: { workspaceState: { update: (key: string, value: unknown) => {
                updates.push([key, value]);
                return Promise.resolve();
            } } }
        });

        const settings = { mode: "custom", customColor: "#733c99" };
        preview.onDidReceiveMessage({ command: "selectAccentColor", data: settings });
        assert.deepStrictEqual(preview.accentColorSettings, settings);
        assert.deepStrictEqual(updates, [["mdbp.accentColorSettings", settings]]);

        preview.onDidReceiveMessage({ command: "selectAccentColor", data: { mode: "custom", customColor: "red" } });
        assert.deepStrictEqual(preview.accentColorSettings, settings);
        assert.strictEqual(updates.length, 1);
    });
});

suite("Theme defaults", () => {
    test("loads the preferred font size from the new theme", () => {
        const preview: BlogView = Object.create(BlogView.prototype);
        const themePath = path.resolve(__dirname, "..", "..", "..", "themes", "wechat-elegant.json");
        const config = JSON.parse(fs.readFileSync(themePath, "utf8")) as Record<string, unknown>;
        assert.strictEqual(preview.normalizeThemeConfig(config, 0)?.defaultFontSize, 16);
        assert.strictEqual(preview.normalizeThemeConfig({ name: "旧主题" }, 0)?.defaultFontSize, undefined);
    });
});
