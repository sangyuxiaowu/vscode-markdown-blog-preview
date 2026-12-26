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
            codeThemeSelect: control(), accentColorSelect: control(), customAccentColor: control(),
            linkReferenceCheckbox: control(), imageHostSelect: control(),
            watermarkStyleSelect: control(), svgImageModeSelect: control(), uploadImagesButton: control(), uploadWxDraftButton: control(),
            wechatAdaptationCheckbox: control(), copyButton: control()
        },
        state: { svgImageMode: "upload" },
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

    assert.equal(messages[0].command, "setSvgImageMode");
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
    window.mdbpApp.svgImages.replaceImage(img);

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
    window.mdbpApp.svgImages.replaceImage(invalid);
    window.mdbpApp.svgImages.replaceImage(invalid);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].data.type, "warning");
    dom.window.close();
});

test("SVG conversion rejects unsupported external resources instead of losing content", async () => {
    const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
    const { window } = dom;
    window.TextDecoder = TextDecoder;
    window.mdbpApp = { vscode: { postMessage() {} } };
    window.eval(fs.readFileSync(path.resolve(__dirname, "../../dist/webview-svg.js"), "utf8"));
    const encode = (source) => Buffer.from(source).toString("base64");
    await assert.rejects(window.mdbpApp.svgImages.rasterizeSvg(
        encode('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/image.png"/></svg>'), "png"
    ), /外部图片或引用/);
    await assert.rejects(window.mdbpApp.svgImages.rasterizeSvg(
        encode('<svg xmlns="http://www.w3.org/2000/svg"><style>.a{fill:url(https://example.com/a)}</style></svg>'), "png"
    ), /外部样式资源/);
    await assert.rejects(window.mdbpApp.svgImages.rasterizeSvg(
        encode('<svg xmlns="http://www.w3.org/2000/svg"><foreignObject/></svg>'), "png"
    ), /不支持转换/);
    dom.window.close();
});

test("SVG mode migrates the old checkbox state and is locked during upload", () => {
    const dom = new JSDOM(fs.readFileSync(path.join(htmlPath, "webview.html"), "utf8"), { runScripts: "outside-only" });
    const { window } = dom;
    const messages = [];
    let saved;
    window.acquireVsCodeApi = () => ({
        getState: () => ({ inlineSvg: true }),
        setState: (state) => { saved = state; },
        postMessage: (message) => messages.push(message)
    });
    for (const script of ["webview-main.js", "webview-render-style.js", "webview-render-transform.js",
        "webview-render-options.js", "webview-render.js", "webview-events.js"]) {
        window.eval(fs.readFileSync(path.join(htmlPath, script), "utf8"));
    }
    const select = window.document.getElementById("svg-image-mode");
    assert.equal(select.value, "inline");
    assert.ok(messages.some((message) => message.command === "setSvgImageMode" && message.data === "inline"));
    select.value = "png";
    select.dispatchEvent(new window.Event("change"));
    assert.equal(saved.svgImageMode, "png");
    assert.ok(messages.some((message) => message.command === "setSvgImageMode" && message.data === "png"));
    window.dispatchEvent(new window.MessageEvent("message", { data: { command: "uploading", data: true } }));
    assert.equal(select.disabled, true);
    window.dispatchEvent(new window.MessageEvent("message", { data: { command: "uploading", data: false } }));
    assert.equal(select.disabled, false);
    select.value = "inline";
    select.dispatchEvent(new window.Event("change"));
    window.mdbpApp.state.latestRenderedInlineHtml = '<svg data-mdbp-inline-svg=""></svg>';
    const draft = window.document.getElementById("upload-wx-draft");
    draft.removeAttribute("disabled");
    draft.click();
    assert.ok(messages.some((message) => message.command === "msg" && /箭头/.test(message.data.message)));
    assert.ok(messages.some((message) => message.command === "uploadImages"));
    messages.length = 0;
    window.mdbpApp.state.latestRenderedInlineHtml = '<img data-mdbp-inline-svg="broken">';
    draft.click();
    assert.ok(messages.some((message) => message.command === "msg" && /内嵌失败/.test(message.data.message)));
    assert.equal(messages.some((message) => message.command === "uploadImages"), false);
    dom.window.close();
});

test("settings controls are keyboard-focusable and disabled uploads cannot be activated", () => {
    const dom = new JSDOM(fs.readFileSync(path.join(htmlPath, "webview.html"), "utf8"), { runScripts: "outside-only" });
    const { window } = dom;
    const messages = [];
    window.acquireVsCodeApi = () => ({
        getState: () => ({}),
        setState() {},
        postMessage: (message) => messages.push(message)
    });
    for (const script of ["webview-main.js", "webview-render-style.js", "webview-render-transform.js",
        "webview-render-options.js", "webview-render.js", "webview-events.js"]) {
        window.eval(fs.readFileSync(path.join(htmlPath, script), "utf8"));
    }

    for (const select of window.document.querySelectorAll(".settings select")) {
        assert.equal(select.tabIndex, 0);
    }
    const { state, setUploadButtonEnabled } = window.mdbpApp;
    const upload = window.document.getElementById("upload-images");
    const copy = window.document.getElementById("copy");
    assert.equal(upload.tagName, "BUTTON");
    assert.equal(copy.tagName, "BUTTON");
    state.isImageHostEnabled = true;
    state.selectedImageHostId = "host";
    setUploadButtonEnabled(false);
    upload.click();
    assert.equal(messages.some((message) => message.command === "uploadImages"), false);
    setUploadButtonEnabled(true);
    upload.click();
    assert.ok(messages.some((message) => message.command === "uploadImages" && message.data.hostId === "host"));
    dom.window.close();
});

test("failed image upload cancels pending draft publication", () => {
    const handlers = {};
    const messages = [];
    const control = () => ({ addEventListener() {} });
    const app = {
        refs: {
            previewWrapper: control(), fontSizeSelect: control(), fontFamilySelect: control(),
            themeSelect: control(), codeThemeSelect: control(), accentColorSelect: control(),
            customAccentColor: control(), linkReferenceCheckbox: control(),
            imageHostSelect: control(), watermarkStyleSelect: control(), svgImageModeSelect: control(),
            uploadImagesButton: control(), uploadWxDraftButton: control(), wechatAdaptationCheckbox: control(),
            copyButton: control()
        },
        state: { pendingWxDraftPublish: true },
        render: { applyTheme() {} },
        syncSettingsHeight() {},
        syncWxDraftButton() {},
        vscode: { postMessage: (message) => messages.push(message) }
    };
    vm.runInNewContext(fs.readFileSync(path.join(htmlPath, "webview-events.js"), "utf8"), {
        window: { mdbpApp: app, addEventListener: (name, handler) => { handlers[name] = handler; } }
    });
    handlers.message({ data: { command: "uploading", data: false, success: false } });
    assert.equal(app.state.pendingWxDraftPublish, false);
    assert.equal(messages.some((message) => message.command === "publishWxDraft"), false);
});

test("accent colors work independently of the theme and restore theme defaults", () => {
    const html = fs.readFileSync(path.join(htmlPath, "webview.html"), "utf8");
    const dom = new JSDOM(html, { runScripts: "outside-only" });
    const { window } = dom;
    const messages = [];
    window.acquireVsCodeApi = () => ({
        getState: () => ({}),
        setState() {},
        postMessage: (message) => messages.push(message)
    });
    for (const script of ["webview-main.js", "webview-render-style.js", "webview-render-transform.js",
        "webview-render-options.js", "webview-render.js", "webview-events.js"]) {
        window.eval(fs.readFileSync(path.join(htmlPath, script), "utf8"));
    }

    const root = path.resolve(__dirname, "../..");
    const files = require(path.join(root, "package.json")).contributes.configuration.properties["mdbp.themeConfigFiles"].default;
    const themes = files.map((file, index) => ({
        ...JSON.parse(fs.readFileSync(path.join(root, file), "utf8")),
        id: index === 0 ? "default" : file
    }));
    const customTheme = { id: "custom-theme", name: "Custom", elementStyles: { h2: { color: "#123456" } } };
    themes.push(customTheme);
    const expressiveThemeIds = ["themes/wechat-business.json", "themes/wechat-nature.json", "themes/wechat-warm.json"];
    assert.equal(themes.filter((theme) => expressiveThemeIds.includes(theme.id)).length, 3);

    const send = (command, data) => window.dispatchEvent(new window.MessageEvent("message", { data: { command, data } }));
    send("updateThemes", {
        themes, selectedThemeId: "default", codeThemes: [],
        accentColorSettings: { mode: "default", customColor: "#1d4e89" }
    });
    send("renderMarkdown", '<h1>文章标题</h1><h2>标题</h2><p><strong>重点</strong> <a href="https://example.com">链接</a></p>' +
        "<blockquote><p>引用</p></blockquote><pre><code>代码</code></pre>");
    const app = window.mdbpApp;
    const rendered = () => app.view.shadowView;
    const originalHeading = rendered().querySelector("h2").style.cssText;
    const originalCode = rendered().querySelector("pre").style.cssText;
    const select = window.document.getElementById("accent-color");
    select.value = "#2e6a4c";
    select.dispatchEvent(new window.Event("change"));
    for (const selector of ["h2", "strong", "a", "blockquote", "blockquote p"]) {
        assert.equal(rendered().querySelector(selector).style.color, "rgb(46, 106, 76)");
    }
    assert.equal(rendered().querySelector("pre").style.cssText, originalCode);
    assert.match(app.state.latestRenderedInlineHtml, /rgb\(46, 106, 76\)/);
    assert.equal(messages[messages.length - 1].data.mode, "#2e6a4c");

    const themeSelect = window.document.getElementById("theme");
    themeSelect.value = "themes/wechat.json";
    themeSelect.dispatchEvent(new window.Event("change"));
    assert.equal(rendered().querySelector("h2").style.color, "rgb(46, 106, 76)");
    assert.equal(rendered().querySelector("h2").style.borderLeftColor, "rgb(46, 106, 76)");
    window.document.getElementById("convert-links-to-references").dispatchEvent(new window.Event("change"));
    assert.equal(rendered().querySelector("[data-mdbp-link-text]").style.color, "rgb(46, 106, 76)");

    select.value = "custom";
    select.dispatchEvent(new window.Event("change"));
    const picker = window.document.getElementById("accent-color-custom");
    assert.equal(picker.hidden, false);
    picker.value = "#733c99";
    picker.dispatchEvent(new window.Event("input"));
    picker.dispatchEvent(new window.Event("change"));
    assert.equal(rendered().querySelector("h2").style.color, "rgb(115, 60, 153)");
    assert.equal(messages[messages.length - 1].data.customColor, "#733c99");

    themeSelect.value = "custom-theme";
    themeSelect.dispatchEvent(new window.Event("change"));
    assert.equal(rendered().querySelector("h2").style.color, "rgb(115, 60, 153)");
    select.value = "default";
    select.dispatchEvent(new window.Event("change"));
    assert.equal(picker.hidden, true);
    assert.equal(rendered().querySelector("h2").style.color, "rgb(18, 52, 86)");
    themeSelect.value = "default";
    themeSelect.dispatchEvent(new window.Event("change"));
    assert.equal(rendered().querySelector("h2").style.cssText, originalHeading);

    send("updateThemes", {
        themes, selectedThemeId: "default", codeThemes: [],
        accentColorSettings: { mode: "custom", customColor: "#733c99" }
    });
    assert.equal(select.value, "custom");
    assert.equal(picker.value, "#733c99");
    assert.equal(rendered().querySelector("h2").style.color, "rgb(115, 60, 153)");

    select.value = "default";
    select.dispatchEvent(new window.Event("change"));
    const headingColors = new Set();
    const headingDesigns = new Set();
    for (const theme of themes.filter((item) => expressiveThemeIds.includes(item.id))) {
        themeSelect.value = theme.id;
        themeSelect.dispatchEvent(new window.Event("change"));
        const title = rendered().querySelector("h1");
        const quote = rendered().querySelector("blockquote");
        headingColors.add(rendered().querySelector("h2").style.color);
        assert.ok(title.style.backgroundColor);
        assert.ok(title.style.padding);
        assert.ok(quote.style.borderLeftStyle);
        headingDesigns.add([title.style.backgroundColor, title.style.borderLeftStyle, title.style.borderTopStyle,
            title.style.borderRadius, title.style.textAlign].join("|"));
        const copied = window.document.createElement("div");
        copied.innerHTML = app.state.latestRenderedInlineHtml;
        assert.equal(copied.querySelector("h1").style.backgroundColor, title.style.backgroundColor);
        assert.equal(window.document.getElementById("wechat-adaptation").checked, true);
        assert.equal(window.document.getElementById("upload-wx-draft").style.display, "inline-flex");
        const background = title.style.backgroundColor;
        select.value = "#1d4e89";
        select.dispatchEvent(new window.Event("change"));
        assert.equal(rendered().querySelector("h1").style.color, "rgb(29, 78, 137)");
        assert.equal(rendered().querySelector("h1").style.backgroundColor, background);
        select.value = "default";
        select.dispatchEvent(new window.Event("change"));
    }
    assert.equal(headingColors.size, 3);
    assert.equal(headingDesigns.size, 3);
    dom.window.close();
});

test("elegant theme follows the supplied typography and respects manual font size", () => {
    const dom = new JSDOM(fs.readFileSync(path.join(htmlPath, "webview.html"), "utf8"), { runScripts: "outside-only" });
    const { window } = dom;
    window.acquireVsCodeApi = () => ({ getState: () => ({}), setState() {}, postMessage() {} });
    for (const script of ["webview-main.js", "webview-render-style.js", "webview-render-transform.js",
        "webview-render-options.js", "webview-render.js", "webview-events.js"]) {
        window.eval(fs.readFileSync(path.join(htmlPath, script), "utf8"));
    }

    const root = path.resolve(__dirname, "../..");
    const loadTheme = (file, id) => ({ ...JSON.parse(fs.readFileSync(path.join(root, "themes", file), "utf8")), id });
    const themes = [loadTheme("default.json", "default"), loadTheme("wechat-elegant.json", "elegant")];
    const send = (command, data) => window.dispatchEvent(new window.MessageEvent("message", { data: { command, data } }));
    send("updateThemes", {
        themes, selectedThemeId: "elegant", codeThemes: [],
        accentColorSettings: { mode: "default", customColor: "#1d4e89" }
    });
    send("renderMarkdown", '<h1>标题</h1><h2>小标题</h2><p id="content">正文内容</p>' +
        '<p><img src="data:image/png;base64,AA==" alt=""></p><svg data-mdbp-inline-svg viewBox="0 0 10 10"></svg>' +
        "<blockquote><p>引用</p></blockquote>");
    const app = window.mdbpApp;
    const rendered = () => app.view.shadowView;
    const title = rendered().querySelector("h1");
    const paragraph = rendered().querySelector("#content");
    const image = rendered().querySelector("img");
    const fontSelect = window.document.getElementById("font-size");
    assert.equal(fontSelect.value, "16");
    assert.equal(title.style.fontSize, "20px");
    assert.equal(rendered().querySelector("h2").style.fontSize, "20px");
    assert.equal(title.style.lineHeight, "1.5");
    assert.equal(title.style.fontWeight, "bold");
    assert.equal(title.style.marginTop, "10px");
    assert.equal(title.style.marginBottom, "10px");
    assert.equal(title.style.color, "rgb(89, 97, 114)");
    assert.match(title.style.fontFamily, /Lato/);
    assert.equal(paragraph.style.fontSize, "16px");
    assert.equal(paragraph.style.fontWeight, "300");
    assert.equal(paragraph.style.margin, "13px auto");
    assert.match(paragraph.style.fontFamily, /Lato/);
    assert.equal(image.style.width, "566px");
    assert.equal(image.style.maxWidth, "100%");
    assert.equal(image.style.height, "auto");
    assert.equal(image.style.marginTop, "15px");
    assert.equal(image.style.marginBottom, "30px");
    assert.equal(image.style.borderRadius, "3px");
    assert.match(image.style.boxShadow, /rgba\(27, 31, 35, 0\.15\)/);
    assert.match(image.style.boxShadow, /rgba\(106, 115, 125, 0\.35\)/);
    assert.equal(rendered().querySelector("svg").style.width, "566px");
    assert.equal(rendered().querySelector("svg").style.maxWidth, "100%");
    assert.equal(rendered().querySelector("blockquote p").style.backgroundColor, "transparent");
    const copied = window.document.createElement("div");
    copied.innerHTML = app.state.latestRenderedInlineHtml;
    assert.equal(copied.querySelector("#content").style.fontSize, "16px");
    assert.equal(copied.querySelector("img").style.width, "566px");

    const themeSelect = window.document.getElementById("theme");
    themeSelect.value = "default";
    themeSelect.dispatchEvent(new window.Event("change"));
    assert.equal(fontSelect.value, "15");
    themeSelect.value = "elegant";
    themeSelect.dispatchEvent(new window.Event("change"));
    assert.equal(fontSelect.value, "16");
    fontSelect.value = "14";
    fontSelect.dispatchEvent(new window.Event("change"));
    assert.equal(rendered().querySelector("#content").style.fontSize, "14px");
    themeSelect.value = "default";
    themeSelect.dispatchEvent(new window.Event("change"));
    themeSelect.value = "elegant";
    themeSelect.dispatchEvent(new window.Event("change"));
    assert.equal(fontSelect.value, "14");
    assert.equal(rendered().querySelector("#content").style.fontSize, "14px");
    send("updateThemes", {
        themes, selectedThemeId: "elegant", codeThemes: [],
        accentColorSettings: { mode: "default", customColor: "#1d4e89" }
    });
    assert.equal(fontSelect.value, "14");

    const accent = window.document.getElementById("accent-color");
    accent.value = "#2e6a4c";
    accent.dispatchEvent(new window.Event("change"));
    assert.equal(rendered().querySelector("h1").style.color, "rgb(46, 106, 76)");
    assert.equal(rendered().querySelector("#content").style.color, "rgb(89, 97, 114)");
    assert.equal(rendered().querySelector("img").style.width, "566px");
    const fontFamily = window.document.getElementById("font-family");
    fontFamily.value = "serif";
    fontFamily.dispatchEvent(new window.Event("change"));
    assert.match(rendered().querySelector("#content").style.fontFamily, /Georgia/);
    dom.window.close();
});
