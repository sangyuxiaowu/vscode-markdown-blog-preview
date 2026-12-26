const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { TextDecoder } = require("node:util");
const { JSDOM } = require("jsdom");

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
            watermarkStyleSelect: control(), inlineSvgCheckbox: control(), uploadImagesButton: control(), uploadWxDraftButton: control(),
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

    assert.equal(messages[0].command, "setInlineSvg");
    messages.length = 0;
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

test("inline SVG retains shapes and styles but removes executable content", () => {
    const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
    const { window } = dom;
    const messages = [];
    window.TextDecoder = TextDecoder;
    window.mdbpApp = { vscode: { postMessage: (message) => messages.push(message) } };
    window.eval(fs.readFileSync(path.resolve(__dirname, "../../dist/webview-svg.js"), "utf8"));

    const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' +
        '<style>.shape{fill:red}</style><script>alert(1)</script>' +
        '<rect class="shape" width="10" height="10" onload="alert(1)"/></svg>';
    const img = window.document.createElement("img");
    img.setAttribute("data-mdbp-inline-svg", Buffer.from(source).toString("base64"));
    img.setAttribute("alt", "示意图");
    img.setAttribute("style", "width: 50%");
    window.document.body.appendChild(img);
    window.mdbpApp.inlineSvg.replaceImage(img);

    const svg = window.document.querySelector("svg");
    assert.ok(svg);
    assert.equal(svg.getAttribute("viewBox"), "0 0 10 10");
    assert.equal(svg.querySelector("style").textContent, ".shape{fill:red}");
    assert.ok(svg.querySelector("rect.shape"));
    assert.equal(svg.getAttribute("aria-label"), "示意图");
    assert.equal(svg.style.width, "50%");
    assert.equal(svg.querySelector("script"), null);
    assert.equal(svg.querySelector("rect").hasAttribute("onload"), false);
    assert.deepEqual(messages, []);

    Object.assign(window.mdbpApp, {
        state: { currentThemes: [], selectedCodeThemeId: "default" },
        refs: { fontSizeSelect: { value: "15" }, fontFamilySelect: { value: "sans" } },
        findThemeById: () => undefined,
        findCodeThemeById: () => undefined
    });
    window.eval(fs.readFileSync(path.join(htmlPath, "webview-render-style.js"), "utf8"));
    window.document.body.insertAdjacentHTML("beforeend", '<svg><style>.other{fill:blue}</style></svg>');
    const rendered = window.mdbpApp.renderStyle.applyInlineThemeAndTypography(window.document.body);
    assert.equal(rendered.querySelector("svg style").textContent, ".shape{fill:red}");
    assert.equal(rendered.querySelector("svg:not([data-mdbp-inline-svg]) style"), null);

    const invalid = window.document.createElement("img");
    invalid.setAttribute("data-mdbp-inline-svg", Buffer.from("<svg>").toString("base64"));
    window.document.body.appendChild(invalid);
    window.mdbpApp.inlineSvg.replaceImage(invalid);
    window.mdbpApp.inlineSvg.replaceImage(invalid);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].data.type, "warning");
    dom.window.close();
});

test("failed image upload cancels pending draft publication", () => {
    const handlers = {};
    const messages = [];
    const control = () => ({ addEventListener() {} });
    const app = {
        refs: {
            previewWrapper: control(), fontSizeSelect: control(), fontFamilySelect: control(),
            themeSelect: control(), codeThemeSelect: control(), linkReferenceCheckbox: control(),
            imageHostSelect: control(), watermarkStyleSelect: control(), inlineSvgCheckbox: control(),
            uploadImagesButton: control(), uploadWxDraftButton: control(), wechatAdaptationCheckbox: control(),
            copyButton: control()
        },
        state: { pendingWxDraftPublish: true },
        render: { applyTheme() {} },
        syncSettingsHeight() {},
        vscode: { postMessage: (message) => messages.push(message) }
    };
    vm.runInNewContext(fs.readFileSync(path.join(htmlPath, "webview-events.js"), "utf8"), {
        window: { mdbpApp: app, addEventListener: (name, handler) => { handlers[name] = handler; } }
    });
    handlers.message({ data: { command: "uploading", data: false, success: false } });
    assert.equal(app.state.pendingWxDraftPublish, false);
    assert.equal(messages.some((message) => message.command === "publishWxDraft"), false);
});
