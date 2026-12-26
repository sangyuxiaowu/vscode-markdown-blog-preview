(function () {
    const app = window.mdbpApp;
    if (!app || !app.render) {
        return;
    }

    const refs = app.refs;
    const state = app.state;
    let pendingExtensionScrollTop = null;
    let scrollFrame = null;

    function rerenderLatestMarkdown() {
        app.render.renderMarkdownToPreview(state.latestMarkdownHtml);
    }

    function postCommand(command, data) {
        app.vscode.postMessage({ command, data });
    }

    function updateAccentControls(settings) {
        const mode = typeof settings?.mode === "string" ? settings.mode : "default";
        const customColor = /^#[0-9a-f]{6}$/i.test(settings?.customColor) ? settings.customColor : "#1d4e89";
        refs.accentColorSelect.value = mode;
        state.accentColorMode = refs.accentColorSelect.value || "default";
        state.customAccentColor = customColor;
        refs.customAccentColor.value = customColor;
        refs.customAccentColor.hidden = state.accentColorMode !== "custom";
        app.syncSettingsHeight();
    }

    function saveAccentColor() {
        postCommand("selectAccentColor", {
            mode: state.accentColorMode,
            customColor: state.customAccentColor
        });
    }

    // ===== UI 事件 =====
    refs.fontSizeSelect.addEventListener("change", () => {
        state.fontSizeManuallySelected = true;
        app.render.applyFontSize(refs.fontSizeSelect.value);
    });

    refs.fontFamilySelect.addEventListener("change", () => {
        rerenderLatestMarkdown();
    });

    refs.themeSelect.addEventListener("change", () => {
        app.render.applyTheme(refs.themeSelect.value);
        app.syncLinkReferenceCheckbox(refs.themeSelect.value);
        app.syncWechatAdaptationCheckbox(refs.themeSelect.value);
        postCommand("selectTheme", refs.themeSelect.value);
    });

    refs.codeThemeSelect.addEventListener("change", () => {
        state.selectedCodeThemeId = refs.codeThemeSelect.value;
        rerenderLatestMarkdown();
        postCommand("selectCodeTheme", state.selectedCodeThemeId);
    });

    refs.accentColorSelect.addEventListener("change", () => {
        updateAccentControls({ mode: refs.accentColorSelect.value, customColor: state.customAccentColor });
        rerenderLatestMarkdown();
        saveAccentColor();
    });

    refs.customAccentColor.addEventListener("input", () => {
        state.customAccentColor = refs.customAccentColor.value;
        rerenderLatestMarkdown();
    });
    refs.customAccentColor.addEventListener("change", saveAccentColor);

    refs.linkReferenceCheckbox.addEventListener("change", () => {
        state.linkReferenceOverrides[state.selectedThemeId] = refs.linkReferenceCheckbox.checked;
        app.updateWebviewState();
        rerenderLatestMarkdown();
    });

    refs.imageHostSelect.addEventListener("change", () => {
        state.selectedImageHostId = refs.imageHostSelect.value;
        app.updateWebviewState();
        postCommand("selectImageHost", state.selectedImageHostId);
    });

    refs.watermarkStyleSelect.addEventListener("change", () => {
        state.selectedWatermarkStyleId = refs.watermarkStyleSelect.value;
        app.updateWebviewState();
        postCommand("selectWatermarkStyle", state.selectedWatermarkStyleId);
    });

    refs.inlineSvgCheckbox.addEventListener("change", () => {
        state.inlineSvg = refs.inlineSvgCheckbox.checked;
        app.updateWebviewState();
        postCommand("setInlineSvg", state.inlineSvg);
    });

    refs.uploadImagesButton.addEventListener("click", () => {
        if (!state.isImageHostEnabled || !state.selectedImageHostId || refs.uploadImagesButton.hasAttribute("disabled")) {
            return;
        }

        postCommand("uploadImages", {
            hostId: state.selectedImageHostId,
            watermarkStyleId: state.selectedWatermarkStyleId
        });
    });

    refs.uploadWxDraftButton.addEventListener("click", () => {
        if (refs.uploadWxDraftButton.hasAttribute("disabled")) {
            return;
        }

        state.pendingWxDraftPublish = true;
        postCommand("uploadImages", {
            hostId: state.selectedImageHostId,
            watermarkStyleId: state.selectedWatermarkStyleId
        });
    });

    refs.wechatAdaptationCheckbox.addEventListener("change", () => {
        state.wechatAdaptationOverrides[state.selectedThemeId] = refs.wechatAdaptationCheckbox.checked;
        app.updateWebviewState();
        rerenderLatestMarkdown();
    });

    refs.copyButton.addEventListener("click", async () => {
        const copied = await app.render.copyPreviewContent();
        postCommand("msg", {
            type: copied ? "success" : "warning",
            message: copied ? "复制成功" : "复制失败"
        });
    });

    refs.previewWrapper.addEventListener("scroll", () => {
        if (pendingExtensionScrollTop !== null && Math.abs(refs.previewWrapper.scrollTop - pendingExtensionScrollTop) < 1) {
            pendingExtensionScrollTop = null;
            return;
        }
        pendingExtensionScrollTop = null;
        if (scrollFrame !== null) {
            return;
        }
        scrollFrame = requestAnimationFrame(() => {
            scrollFrame = null;
            const denominator = refs.previewWrapper.scrollHeight - refs.previewWrapper.clientHeight;
            if (denominator > 0) {
                postCommand("scroll", Math.min(1, Math.max(0, refs.previewWrapper.scrollTop / denominator)));
            }
        });
    });

    // ===== 扩展消息 =====
    window.addEventListener("message", (event) => {
        const message = event.data;
        switch (message.command) {
            case "scroll": {
                if (typeof message.data !== "number" || !Number.isFinite(message.data)) {
                    break;
                }
                if (scrollFrame !== null) {
                    cancelAnimationFrame(scrollFrame);
                    scrollFrame = null;
                }
                const maxScrollTop = Math.max(0, refs.previewWrapper.scrollHeight - refs.previewWrapper.clientHeight);
                pendingExtensionScrollTop = maxScrollTop * Math.min(1, Math.max(0, message.data));
                refs.previewWrapper.scrollTo(0, pendingExtensionScrollTop);
                break;
            }
            case "renderMarkdown": {
                state.latestMarkdownHtml = message.data || "";
                rerenderLatestMarkdown();
                break;
            }
            case "updateThemes": {
                const payload = message.data;
                if (Array.isArray(payload)) {
                    app.render.setThemeOptions(payload);
                    break;
                }

                updateAccentControls(payload?.accentColorSettings);
                app.render.setThemeOptions(
                    Array.isArray(payload?.themes) ? payload.themes : [],
                    typeof payload?.selectedThemeId === "string" ? payload.selectedThemeId : undefined
                );
                app.render.setCodeThemeOptions(
                    Array.isArray(payload?.codeThemes) ? payload.codeThemes : [],
                    typeof payload?.selectedCodeThemeId === "string" ? payload.selectedCodeThemeId : undefined
                );
                break;
            }
            case "updateImageHosts": {
                const payload = message.data || {};
                app.render.setImageHostOptions(
                    Boolean(payload.enabled),
                    Array.isArray(payload.hosts) ? payload.hosts : [],
                    typeof payload.selectedHostId === "string" ? payload.selectedHostId : ""
                );
                app.render.setWatermarkStyleOptions(
                    Array.isArray(payload.watermarkStyles) ? payload.watermarkStyles : [],
                    typeof payload.selectedWatermarkStyleId === "string" ? payload.selectedWatermarkStyleId : ""
                );
                break;
            }
            case "uploading": {
                const uploading = Boolean(message.data);
                if (uploading) {
                    app.setUploadButtonEnabled(false);
                } else if (state.isImageHostEnabled && state.selectedImageHostId) {
                    app.setUploadButtonEnabled(true);
                }

                if (!uploading && state.pendingWxDraftPublish) {
                    state.pendingWxDraftPublish = false;
                    if (message.success !== false) {
                        postCommand("publishWxDraft", {
                            renderedHtml: state.latestRenderedInlineHtml || app.view.shadowView.innerHTML || ""
                        });
                    }
                }
                break;
            }
            case "wxDraftUploading": {
                app.setWxDraftUploading(Boolean(message.data));
                break;
            }
        }
    });

    // ===== 初始化 =====
    app.render.applyTheme("default");
    updateAccentControls({ mode: state.accentColorMode, customColor: state.customAccentColor });
    app.syncSettingsHeight();
    refs.inlineSvgCheckbox.checked = state.inlineSvg;
    postCommand("setInlineSvg", state.inlineSvg);
})();
