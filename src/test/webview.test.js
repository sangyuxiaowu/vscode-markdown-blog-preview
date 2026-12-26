const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const htmlPath = path.resolve(__dirname, "../../html");

test("watermark options honor an explicit no-watermark selection", () => {
    const select = {
        innerHTML: "",
        value: "",
        appendChild() {}
    };
    const app = {
        refs: { watermarkStyleSelect: select },
        state: { selectedWatermarkStyleId: "saved" },
        updateWebviewState() {}
    };
    const document = { createElement: () => ({}) };
    vm.runInNewContext(fs.readFileSync(path.join(htmlPath, "webview-render-options.js"), "utf8"), {
        window: { mdbpApp: app },
        document
    });

    const styles = [{ id: "saved", name: "Saved" }];
    app.renderOptions.setWatermarkStyleOptions(styles, "saved");
    assert.equal(select.value, "saved");
    app.renderOptions.setWatermarkStyleOptions(styles, "");
    assert.equal(select.value, "");
    assert.equal(app.state.selectedWatermarkStyleId, "");
});

test("preview scroll uses the scrollable range and does not echo extension scrolls", () => {
    const handlers = {};
    const messages = [];
    const frames = new Map();
    let nextFrame = 0;
    const control = () => ({ addEventListener() {} });
    const wrapper = {
        scrollTop: 0,
        scrollHeight: 1200,
        clientHeight: 200,
        addEventListener: (name, handler) => { handlers[name] = handler; },
        scrollTo: (_x, y) => { wrapper.scrollTop = y; }
    };
    const app = {
        refs: {
            previewWrapper: wrapper,
            fontSizeSelect: control(), fontFamilySelect: control(), themeSelect: control(),
            codeThemeSelect: control(), linkReferenceCheckbox: control(), imageHostSelect: control(),
            watermarkStyleSelect: control(), uploadImagesButton: control(), uploadWxDraftButton: control(),
            wechatAdaptationCheckbox: control(), copyButton: control()
        },
        state: {},
        render: { applyTheme() {} },
        syncSettingsHeight() {},
        vscode: { postMessage: (message) => messages.push(message) }
    };
    const window = {
        mdbpApp: app,
        addEventListener: (name, handler) => { handlers[name] = handler; }
    };
    vm.runInNewContext(fs.readFileSync(path.join(htmlPath, "webview-events.js"), "utf8"), {
        window,
        requestAnimationFrame: (callback) => {
            const id = ++nextFrame;
            frames.set(id, callback);
            return id;
        },
        cancelAnimationFrame: (id) => frames.delete(id)
    });

    handlers.message({ data: { command: "scroll", data: 0.5 } });
    assert.equal(wrapper.scrollTop, 500);
    handlers.scroll();
    assert.equal(frames.size, 0);
    assert.equal(messages.length, 0);

    wrapper.scrollTop = 1000;
    handlers.scroll();
    handlers.scroll();
    assert.equal(frames.size, 1);
    for (const callback of frames.values()) {
        callback();
    }
    assert.equal(messages.length, 1);
    assert.equal(messages[0].command, "scroll");
    assert.equal(messages[0].data, 1);
});
