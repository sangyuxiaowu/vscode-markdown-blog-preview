(function () {
    const vscode = acquireVsCodeApi();

    // 获取 DOM 引用
    const refs = {
        previewWrapper: document.getElementsByClassName("preview-wrapper")[0],
        previewInfo: document.getElementsByClassName("preview")[0],
        settings: document.querySelector(".settings"),
        fontSizeSelect: document.getElementById("font-size"),
        fontFamilySelect: document.getElementById("font-family"),
        themeSelect: document.getElementById("theme"),
        codeThemeSelect: document.getElementById("code-theme"),
        accentColorSelect: document.getElementById("accent-color"),
        customAccentColor: document.getElementById("accent-color-custom"),
        imageHostRow: document.getElementById("image-host-row"),
        imageHostSelect: document.getElementById("image-host"),
        watermarkStyleSelect: document.getElementById("watermark-style"),
        svgImageModeSelect: document.getElementById("svg-image-mode"),
        uploadImagesButton: document.getElementById("upload-images"),
        uploadWxDraftButton: document.getElementById("upload-wx-draft"),
        linkReferenceCheckbox: document.getElementById("convert-links-to-references"),
        wechatAdaptationCheckbox: document.getElementById("wechat-adaptation"),
        viewHost: document.getElementById("view-host"),
        copyButton: document.getElementById("copy")
    };

    // 初始化状态
    const initialState = vscode.getState() || {};

    // 定义全局状态对象
    const state = {
        latestMarkdownHtml: "",
        latestRenderedInlineHtml: "",
        currentThemes: [],
        currentCodeThemes: [],
        selectedThemeId: "default",
        selectedCodeThemeId: "default",
        defaultFontSize: refs.fontSizeSelect.value,
        fontSizeManuallySelected: false,
        accentColorMode: "default",
        customAccentColor: "#1d4e89",
        currentWatermarkStyles: [],
        selectedImageHostId: initialState.selectedImageHostId || "",
        selectedWatermarkStyleId: initialState.selectedWatermarkStyleId || "",
        svgImageMode: ["upload", "inline", "png", "jpg"].includes(initialState.svgImageMode)
            ? initialState.svgImageMode
            : (initialState.inlineSvg === true ? "inline" : "upload"),
        isImageHostEnabled: false,
        isImageUploading: false,
        isWxDraftUploading: false,
        pendingWxDraftPublish: false,
        linkReferenceOverrides: initialState.linkReferenceOverrides && typeof initialState.linkReferenceOverrides === "object"
            ? initialState.linkReferenceOverrides
            : {},
        wechatAdaptationOverrides: initialState.wechatAdaptationOverrides && typeof initialState.wechatAdaptationOverrides === "object"
            ? initialState.wechatAdaptationOverrides
            : {}
    };


    // 创建 Shadow DOM 并将预览内容放入其中，隔离样式
    const shadowRoot = refs.viewHost.attachShadow({ mode: "open" });
    const shadowStyle = document.createElement("style");
    shadowStyle.textContent = "\n        :host { display: block; }\n        #view { display: block; }\n    ";
    const shadowView = document.createElement("div");
    shadowView.id = "view";
    shadowRoot.append(shadowStyle, shadowView);
    

    function findThemeById(themeId) {
        return state.currentThemes.find((theme) => theme.id === themeId);
    }

    function findCodeThemeById(codeThemeId) {
        return state.currentCodeThemes.find((theme) => theme.id === codeThemeId);
    }

    function updateWebviewState() {
        vscode.setState({
            selectedImageHostId: state.selectedImageHostId,
            selectedWatermarkStyleId: state.selectedWatermarkStyleId,
            svgImageMode: state.svgImageMode,
            linkReferenceOverrides: state.linkReferenceOverrides,
            wechatAdaptationOverrides: state.wechatAdaptationOverrides
        });
    }

    function setUploadButtonEnabled(enabled) {
        if (enabled) {
            refs.uploadImagesButton.removeAttribute("disabled");
            refs.uploadImagesButton.removeAttribute("aria-disabled");
            return;
        }

        refs.uploadImagesButton.setAttribute("disabled", "disabled");
        refs.uploadImagesButton.setAttribute("aria-disabled", "true");
    }

    function setWxDraftButtonEnabled(enabled) {
        if (enabled) {
            refs.uploadWxDraftButton.removeAttribute("disabled");
            refs.uploadWxDraftButton.removeAttribute("aria-disabled");
            return;
        }

        refs.uploadWxDraftButton.setAttribute("disabled", "disabled");
        refs.uploadWxDraftButton.setAttribute("aria-disabled", "true");
    }

    function syncSettingsHeight() {
        document.documentElement.style.setProperty("--settings-height", `${Math.ceil(refs.settings.getBoundingClientRect().height)}px`);
    }
    window.addEventListener("resize", syncSettingsHeight);
    if (typeof ResizeObserver === "function") {
        new ResizeObserver(syncSettingsHeight).observe(refs.settings);
    }

    function isWechatTheme(themeId) {
        const theme = findThemeById(themeId);
        const themeName = typeof theme?.name === "string" ? theme.name : "";
        return themeName.includes("微信");
    }

    function getThemeOverrideValue(overrides, themeId) {
        if (Object.prototype.hasOwnProperty.call(overrides, themeId)) {
            return Boolean(overrides[themeId]);
        }

        return isWechatTheme(themeId);
    }

    function getLinkReferenceEnabled(themeId) {
        return getThemeOverrideValue(state.linkReferenceOverrides, themeId);
    }

    function syncLinkReferenceCheckbox(themeId) {
        refs.linkReferenceCheckbox.checked = getLinkReferenceEnabled(themeId);
    }

    function getWechatAdaptationEnabled(themeId) {
        return getThemeOverrideValue(state.wechatAdaptationOverrides, themeId);
    }

    function syncWechatAdaptationCheckbox(themeId) {
        refs.wechatAdaptationCheckbox.checked = getWechatAdaptationEnabled(themeId);
    }

    function syncWxDraftButton() {
        const visible = isWechatTheme(state.selectedThemeId);
        refs.uploadWxDraftButton.style.display = visible ? "inline-flex" : "none";
        setWxDraftButtonEnabled(visible && state.isImageHostEnabled && Boolean(state.selectedImageHostId) &&
            !state.isWxDraftUploading && !state.isImageUploading);
    }

    function setWxDraftUploading(uploading) {
        state.isWxDraftUploading = Boolean(uploading);
        syncWxDraftButton();
    }

    window.mdbpApp = {
        vscode,
        refs,
        state,
        view: {
            shadowRoot,
            shadowView
        },
        findThemeById,
        findCodeThemeById,
        updateWebviewState,
        setUploadButtonEnabled,
        setWxDraftButtonEnabled,
        syncSettingsHeight,
        getLinkReferenceEnabled,
        syncLinkReferenceCheckbox,
        getWechatAdaptationEnabled,
        syncWechatAdaptationCheckbox,
        syncWxDraftButton,
        setWxDraftUploading
    };
})();
