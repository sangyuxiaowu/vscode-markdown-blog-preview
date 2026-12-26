import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { BlogView } from "../../BlogPreviewWebview";

suite("Theme loading", () => {
    const extensionPath = path.resolve(__dirname, "..", "..", "..");
    let tempPath: string;
    let customPath: string;
    let workspaceThemePath: string;

    suiteSetup(() => {
        tempPath = fs.mkdtempSync(path.join(os.tmpdir(), "mdbp-themes-"));
        customPath = path.join(tempPath, "custom.json");
        workspaceThemePath = path.join(tempPath, "themes", "wechat.json");
        fs.mkdirSync(path.dirname(workspaceThemePath));
        fs.writeFileSync(customPath, JSON.stringify({ name: "自定义主题" }));
        fs.writeFileSync(workspaceThemePath, JSON.stringify({ name: "工作区微信主题" }));
    });

    suiteTeardown(() => {
        fs.unlinkSync(customPath);
        fs.unlinkSync(workspaceThemePath);
        fs.rmdirSync(path.dirname(workspaceThemePath));
        fs.rmdirSync(tempPath);
    });

    function createPreview(workspacePath = ""): BlogView {
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, {
            context: { extensionPath },
            currentWorkspacePath: workspacePath,
            selectedThemeId: "default"
        });
        return preview;
    }

    test("loads every built-in theme when the configured list is empty", () => {
        const preview = createPreview();
        const files = vscode.workspace.getConfiguration("mdbp").inspect<string[]>("themeConfigFiles")?.defaultValue;
        assert.ok(files && files.length > 1);
        const themes = preview.loadThemeConfigs([]);
        assert.strictEqual(themes[0].id, "default");
        assert.strictEqual(themes.length, files.length);
        for (const file of files.slice(1)) {
            assert.ok(themes.some(theme => theme.id === path.resolve(extensionPath, file)), file);
        }
    });

    test("merges custom themes with built-ins, deduplicates paths, and retains the selected ID", () => {
        const preview = createPreview(tempPath);
        const selectedId = process.platform === "win32" ? customPath.toUpperCase() : customPath;
        preview.selectedThemeId = selectedId;
        const themes = preview.loadThemeConfigs([
            "custom.json",
            customPath,
            path.join(extensionPath, "themes", "wechat-business.json"),
            "themes/wechat-business.json"
        ]);
        assert.strictEqual(themes.filter(theme => theme.name === "自定义主题").length, 1);
        assert.strictEqual(themes.find(theme => theme.name === "自定义主题")?.id, selectedId);
        assert.strictEqual(themes.filter(theme => theme.id === path.join(extensionPath, "themes", "wechat-business.json")).length, 1);
        assert.ok(themes.some(theme => theme.id === path.join(extensionPath, "themes", "wechat-elegant.json")));
    });

    test("keeps workspace path precedence and the saved selected theme", () => {
        const preview = createPreview(tempPath);
        preview.selectedThemeId = workspaceThemePath;
        preview.selectedCodeThemeId = "default";
        const messages: Array<{ data: { selectedThemeId: string } }> = [];
        Object.assign(preview, {
            loadCodeThemeConfigs: () => [],
            view: { webview: { postMessage: (message: { data: { selectedThemeId: string } }) => messages.push(message) } }
        });

        const themes = preview.loadThemeConfigs(["themes/wechat.json", workspaceThemePath]);
        assert.strictEqual(themes.filter(theme => theme.id === workspaceThemePath).length, 1);
        assert.strictEqual(themes.find(theme => theme.id === workspaceThemePath)?.name, "工作区微信主题");
        preview.pushThemeConfigs();
        assert.strictEqual(messages[0].data.selectedThemeId, workspaceThemePath);
    });
});
