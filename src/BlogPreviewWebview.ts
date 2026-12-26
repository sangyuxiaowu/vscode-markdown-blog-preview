import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import { createHash, randomBytes } from "crypto";
import { isDeepStrictEqual } from "util";
import * as YAML from "yaml";
import { parseFragment, DefaultTreeAdapterMap } from "parse5";
import { getImageHostApiUrl, getImageHostSecretKey, getImageHostSettings } from "./imageHostCredentials";
const hljs = require("highlight.js/lib/core");
const bash = require("highlight.js/lib/languages/bash");
const c = require("highlight.js/lib/languages/c");
const cpp = require("highlight.js/lib/languages/cpp");
const csharp = require("highlight.js/lib/languages/csharp");
const css = require("highlight.js/lib/languages/css");
const go = require("highlight.js/lib/languages/go");
const java = require("highlight.js/lib/languages/java");
const javascript = require("highlight.js/lib/languages/javascript");
const json = require("highlight.js/lib/languages/json");
const markdown = require("highlight.js/lib/languages/markdown");
const python = require("highlight.js/lib/languages/python");
const rust = require("highlight.js/lib/languages/rust");
const sql = require("highlight.js/lib/languages/sql");
const typescript = require("highlight.js/lib/languages/typescript");
const xml = require("highlight.js/lib/languages/xml");
const yamlLanguage = require("highlight.js/lib/languages/yaml");

interface ThemeConfigItem {
    id: string;
    name: string;
    previewStyle?: Record<string, string>;
    contentStyle?: Record<string, string>;
    elementStyles?: Record<string, Record<string, string>>;
    contentFontSans?: string;
    contentFontSerif?: string;
    defaultFontSize?: number;
    fixedCodeFont?: string;
    inlineCodeStyle?: Record<string, string>;
    contentCss?: string;
}

interface CodeThemeConfigItem {
    id: string;
    name: string;
    blockStyle?: Record<string, string>;
    codeStyle?: Record<string, string>;
    tokenStyles?: Record<string, Record<string, string>>;
}

interface ImageHostInfo {
    id: string;
    name: string;
    enabled: boolean;
}

interface WatermarkStyleInfo {
    id: string;
    name: string;
}

interface AccentColorSettings {
    mode: string;
    customColor: string;
}

type SvgImageMode = "upload" | "inline" | "png" | "jpg";
type SvgRasterFormat = "png" | "jpg";

interface SvgConversionInfo {
    format: SvgRasterFormat;
    sourceHash: string;
}

interface UploadedImageInfo {
    imageUrl: string;
    svgConversion?: SvgConversionInfo;
}

interface PendingSvgConversion {
    format: SvgRasterFormat;
    timer: ReturnType<typeof setTimeout>;
    resolve: (bytes: Buffer) => void;
    reject: (error: Error) => void;
}

interface ParsedFrontMatter {
    frontMatter: Record<string, unknown>;
    body: string;
}

interface RenderedImage {
    source: string;
    start: number;
    end: number;
}

interface ImageHostApiErrorPayload {
    code?: number;
    msg?: string;
    data?: unknown;
}

interface WxDraftArticlePayload {
    title: string;
    author?: string;
    digest?: string;
    content: string;
    thumbMediaId: string;
    needOpenComment: number;
}

interface WxApiResponsePayload {
    errcode?: number;
    errmsg?: string;
    mediaId?: string;
}

const DEFAULT_THEME_RELATIVE_PATH = "themes/default.json";
const SELECTED_THEME_STORAGE_KEY = "mdbp.selectedThemeId";
const SELECTED_CODE_THEME_STORAGE_KEY = "mdbp.selectedCodeThemeId";
const SELECTED_IMAGE_HOST_STORAGE_KEY = "mdbp.selectedImageHostId";
const SELECTED_WATERMARK_STYLE_STORAGE_KEY = "mdbp.selectedWatermarkStyleId";
const ACCENT_COLOR_STORAGE_KEY = "mdbp.accentColorSettings";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("shell", bash);
hljs.registerLanguage("c", c);
hljs.registerLanguage("h", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("cc", cpp);
hljs.registerLanguage("cxx", cpp);
hljs.registerLanguage("hpp", cpp);
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("cs", csharp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("go", go);
hljs.registerLanguage("golang", go);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("js", javascript);
hljs.registerLanguage("jsx", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("md", markdown);
hljs.registerLanguage("python", python);
hljs.registerLanguage("py", python);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("rs", rust);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("tsx", typescript);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("svg", xml);
hljs.registerLanguage("yaml", yamlLanguage);
hljs.registerLanguage("yml", yamlLanguage);

class BlogView{
    context: vscode.ExtensionContext;
    view: vscode.WebviewPanel;
    isDisposed: boolean = false;
    // 当前工作目录
    currentWorkspacePath: string = "";
    // 当前编辑的文件
    currentEditingFilePath: string = "";
    // 标记是否正在处理来自预览侧的滚动，避免双向同步抖动
    isApplyingWebviewScroll: boolean = false;
    webviewScrollTimer: ReturnType<typeof setTimeout> | undefined;
    previewUpdateTimer: ReturnType<typeof setTimeout> | undefined;
    private readonly disposables: vscode.Disposable[] = [];
    private imageHostStateRevision = 0;
    private imageHostResourcesRevision = 0;
    selectedThemeId: string = "default";
    selectedCodeThemeId: string = "default";
    selectedImageHostId: string = "";
    selectedWatermarkStyleId: string = "";
    accentColorSettings: AccentColorSettings = { mode: "default", customColor: "#1d4e89" };
    svgImageMode: SvgImageMode = "upload";
    svgReadErrors: Set<string> = new Set();
    pendingSvgConversions: Map<string, PendingSvgConversion> = new Map();
    availableImageHosts: ImageHostInfo[] = [];
    availableWatermarkStyles: WatermarkStyleInfo[] = [];

    configureWebviewScripts(webviewScripts: string[]) {
        webviewScripts.push("webview-main.js");
        webviewScripts.push("webview-render-style.js");
        webviewScripts.push("webview-render-transform.js");
        webviewScripts.push("webview-render-options.js");
        webviewScripts.push("../dist/webview-svg.js");
        webviewScripts.push("webview-render.js");
        webviewScripts.push("webview-events.js");
        return webviewScripts;
    }

    constructor(context: vscode.ExtensionContext) {
        this.context = context;
        this.selectedThemeId = context.workspaceState.get<string>(SELECTED_THEME_STORAGE_KEY, "default");
        this.selectedCodeThemeId = context.workspaceState.get<string>(SELECTED_CODE_THEME_STORAGE_KEY, "default");
        this.selectedImageHostId = context.workspaceState.get<string>(SELECTED_IMAGE_HOST_STORAGE_KEY, "");
        this.selectedWatermarkStyleId = context.workspaceState.get<string>(SELECTED_WATERMARK_STYLE_STORAGE_KEY, "");
        const savedAccentColor = context.workspaceState.get<unknown>(ACCENT_COLOR_STORAGE_KEY);
        if (savedAccentColor !== undefined) {
            const settings = this.parseAccentColorSettings(savedAccentColor);
            if (settings) {
                this.accentColorSettings = settings;
            } else {
                console.warn("保存的强调色设置无效");
            }
        }

        // 获取当前工作目录或编辑文件的路径
        this.currentWorkspacePath = vscode.workspace.workspaceFolders?.[0].uri.fsPath || "";
        const editingEditor = vscode.window.activeTextEditor;
        if (editingEditor !== undefined) {
            this.currentEditingFilePath = editingEditor.document.fileName;
        }

        this.view = vscode.window.createWebviewPanel(
            "blogPreview",
            "Markdown Blog Preview",
            vscode.ViewColumn.Two,
            {
                enableScripts: true,
                localResourceRoots: [
                    vscode.Uri.file(path.join(context.extensionPath, "html")), // 插件的 html 文件夹
                    vscode.Uri.file(path.join(context.extensionPath, "dist")),
                    vscode.Uri.file(this.currentWorkspacePath) // 当前工作目录
                ]
            }
        );
        this.view.webview.onDidReceiveMessage(this.onDidReceiveMessage, this, this.disposables);
        this.initialize();
        this.isDisposed = false;
    }

    initialize() {
        this.initializeWebviewHtml();
        this.registerDisposables();
        this.pushThemeConfigs();
        void this.refreshImageHostResources();
    }
    initializeWebviewHtml() {
        let loadingScriptHtml: string[] = [];
        this.configureWebviewScripts([]).forEach(path => {
            const jsUri = this.view.webview.asWebviewUri(vscode.Uri.file(this.getHtmlAssetPath(path)));
            loadingScriptHtml.push(
                `<script defer src="${jsUri}"></script>`);
        });

        const html: string = fs.readFileSync(path.join(this.getHtmlAssetPath(
            "webview.html"))).toString("utf-8");

        this.view.webview.html = html
            .replace(/<insert-csp-source\/>/g, this.view.webview.cspSource)
            .replace(/<insert-vscode-resource\/>/g, loadingScriptHtml.join("\r\n"));
    }
    registerDisposables() {
        this.view.onDidDispose(
            () => {
                this.isDisposed = true;
                clearTimeout(this.previewUpdateTimer);
                clearTimeout(this.webviewScrollTimer);
                for (const pending of this.pendingSvgConversions.values()) {
                    clearTimeout(pending.timer);
                    pending.reject(new Error("预览已关闭，无法转换 SVG"));
                }
                this.pendingSvgConversions.clear();
                for (const disposable of this.disposables.splice(0)) {
                    disposable.dispose();
                }
            },
            null,
            this.disposables
        );

        vscode.workspace.onDidChangeConfiguration(
            (event: vscode.ConfigurationChangeEvent) => {
                if (event.affectsConfiguration("mdbp.themeConfigFiles") || event.affectsConfiguration("mdbp.codeThemeConfigFiles")) {
                    this.pushThemeConfigs();
                    this.updatePreview();
                }

                if (event.affectsConfiguration("mdbp.imageHost.apiUrl") || event.affectsConfiguration("mdbp.imageHost.token")) {
                    void this.refreshImageHostResources();
                }
            },
            null,
            this.disposables
        );
        this.context.secrets.onDidChange((event) => {
            const apiUrl = getImageHostApiUrl();
            if (apiUrl && event.key === getImageHostSecretKey(apiUrl)) {
                void this.refreshImageHostResources();
            }
        }, null, this.disposables);
    }
    dispose() {
        this.view.dispose();
    }

    getHtmlAssetPath(filename: string) {
        return path.join(this.context.extensionPath, "html", filename);
    }

    getPreviewDocument(): vscode.TextDocument | undefined {
        const activeEditor = vscode.window.activeTextEditor;
        if (activeEditor?.document.languageId === "markdown") {
            return activeEditor.document;
        }

        if (this.currentEditingFilePath) {
            const existingDocument = vscode.workspace.textDocuments.find((document) => {
                return document.fileName === this.currentEditingFilePath && document.languageId === "markdown";
            });
            if (existingDocument) {
                return existingDocument;
            }
        }

        return vscode.workspace.textDocuments.find((document) => document.languageId === "markdown");
    }

    schedulePreviewUpdate() {
        clearTimeout(this.previewUpdateTimer);
        this.previewUpdateTimer = setTimeout(() => {
            this.previewUpdateTimer = undefined;
            if (!this.isDisposed) {
                this.updatePreview();
            }
        }, 100);
    }

    updatePreview() {
        clearTimeout(this.previewUpdateTimer);
        this.previewUpdateTimer = undefined;
        if (this.isDisposed) {
            return;
        }
        const previewDocument = this.getPreviewDocument();
        if (previewDocument === undefined) {
            console.log("活动编辑器无效");
            return;
        }

        this.pushThemeConfigs();

        // 更新当前编辑的文件
        this.currentEditingFilePath = previewDocument.fileName;

        const parsedContent = this.parseMarkdownWithFrontMatter(previewDocument.getText());
        const imageHostData = this.getImageHostData(parsedContent.frontMatter, this.selectedImageHostId);

        let data = this.renderMarkdown(parsedContent.body);
        const images = this.findRenderedImages(data);
        for (const image of images.reverse()) {
            const srcValue = image.source.trim();
            if (!this.isLocalImagePath(srcValue)) {
                continue;
            }

            const normalizedSrc = this.normalizeLocalKey(srcValue);
            const isSvg = this.isSvgPath(normalizedSrc);
            if (this.svgImageMode === "inline" && isSvg) {
                const svgUri = this.resolveLocalImagePath(srcValue, previewDocument.fileName);
                if (!svgUri) {
                    continue;
                }
                try {
                    const encoded = fs.readFileSync(svgUri.fsPath).toString("base64");
                    this.svgReadErrors.delete(svgUri.fsPath);
                    data = data.slice(0, image.start) + `data-mdbp-inline-svg="${encoded}"` + data.slice(image.end);
                } catch (error) {
                    if (!this.svgReadErrors.has(svgUri.fsPath)) {
                        this.svgReadErrors.add(svgUri.fsPath);
                        const detail = error instanceof Error ? error.message : String(error);
                        vscode.window.showWarningMessage(`SVG 内嵌失败（${srcValue}）：${detail}`);
                    }
                }
                continue;
            }
            const hostedInfo = imageHostData.images[normalizedSrc];
            let useHostedImage = Boolean(hostedInfo?.imageUrl);
            if (isSvg && hostedInfo) {
                let sourceHash: string | undefined;
                if ((this.svgImageMode === "png" || this.svgImageMode === "jpg") &&
                    hostedInfo.svgConversion?.format === this.svgImageMode) {
                    const svgUri = this.resolveLocalImagePath(srcValue, previewDocument.fileName);
                    if (svgUri) {
                        try {
                            sourceHash = createHash("sha256").update(fs.readFileSync(svgUri.fsPath)).digest("hex");
                            this.svgReadErrors.delete(svgUri.fsPath);
                        } catch (error) {
                            if (!this.svgReadErrors.has(svgUri.fsPath)) {
                                this.svgReadErrors.add(svgUri.fsPath);
                                const detail = error instanceof Error ? error.message : String(error);
                                vscode.window.showWarningMessage(`读取 SVG 失败（${srcValue}）：${detail}`);
                            }
                        }
                    }
                }
                useHostedImage = this.isSvgMappingCurrent(hostedInfo, this.svgImageMode, sourceHash);
            }
            if (useHostedImage && hostedInfo) {
                data = this.replaceImageSource(data, image, hostedInfo.imageUrl);
                continue;
            }

            const imgUri = this.resolveLocalImagePath(srcValue, previewDocument.fileName);
            if (!imgUri) {
                continue;
            }

            const vsImgUri = this.view.webview.asWebviewUri(imgUri);
            data = this.replaceImageSource(data, image, vsImgUri.toString());
        }

        if (this.selectedCodeThemeId !== "default") {
            data = this.highlightCodeBlocksInHtml(data);
        }

        void this.pushImageHostState();

        this.view.webview.postMessage({
            command: "renderMarkdown", data: data
        });
    }

    getImageHostSettings() {
        return getImageHostSettings(this.context.secrets);
    }

    async pushImageHostState(knownSettings?: { enabled: boolean }) {
        const revision = this.imageHostStateRevision = (this.imageHostStateRevision ?? 0) + 1;
        let settings: { enabled: boolean };
        try {
            settings = knownSettings ?? await this.getImageHostSettings();
        } catch {
            if (this.isDisposed || revision !== this.imageHostStateRevision) {
                return;
            }
            void vscode.window.showErrorMessage("读取图床令牌失败，请检查 VS Code 安全存储");
            settings = { enabled: false };
        }
        if (this.isDisposed || revision !== this.imageHostStateRevision) {
            return;
        }
        const activeHostId = this.availableImageHosts.some((host) => host.id === this.selectedImageHostId)
            ? this.selectedImageHostId
            : (this.availableImageHosts[0]?.id || "");
        const activeWatermarkStyleId = this.availableWatermarkStyles.some((style) => style.id === this.selectedWatermarkStyleId)
            ? this.selectedWatermarkStyleId
            : "";

        if (activeHostId !== this.selectedImageHostId) {
            this.persistSelectedImageHost(activeHostId);
            return;
        }
        this.view.webview.postMessage({
            command: "updateImageHosts",
            data: {
                enabled: settings.enabled,
                hosts: this.availableImageHosts,
                selectedHostId: activeHostId,
                watermarkStyles: this.availableWatermarkStyles,
                selectedWatermarkStyleId: activeWatermarkStyleId
            }
        });
    }

    async refreshImageHostResources() {
        if (this.isDisposed) {
            return;
        }
        const revision = this.imageHostResourcesRevision = (this.imageHostResourcesRevision ?? 0) + 1;
        this.imageHostStateRevision = (this.imageHostStateRevision ?? 0) + 1;
        let settings: Awaited<ReturnType<BlogView["getImageHostSettings"]>>;
        try {
            settings = await this.getImageHostSettings();
        } catch {
            if (this.isDisposed || revision !== this.imageHostResourcesRevision) {
                return;
            }
            this.availableImageHosts = [];
            this.availableWatermarkStyles = [];
            void this.pushImageHostState({ enabled: false });
            void vscode.window.showErrorMessage("读取图床令牌失败，请检查 VS Code 安全存储");
            return;
        }
        if (this.isDisposed || revision !== this.imageHostResourcesRevision) {
            return;
        }
        if (!settings.enabled) {
            this.availableImageHosts = [];
            this.availableWatermarkStyles = [];
            void this.pushImageHostState(settings);
            this.updatePreview();
            return;
        }

        const [hostResult, watermarkResult] = await Promise.allSettled([
            this.fetchAvailableImageHosts(settings.apiUrl, settings.token),
            this.fetchAvailableWatermarkStyles(settings.apiUrl, settings.token)
        ]);
        if (this.isDisposed || revision !== this.imageHostResourcesRevision) {
            return;
        }

        if (hostResult.status === "fulfilled") {
            this.availableImageHosts = hostResult.value;
        } else {
            this.availableImageHosts = [];
            const errorMessage = hostResult.reason instanceof Error ? hostResult.reason.message : "未知错误";
            vscode.window.showWarningMessage(`图床服务不可用：${errorMessage}`);
        }

        if (watermarkResult.status === "fulfilled") {
            this.availableWatermarkStyles = watermarkResult.value;
        } else {
            this.availableWatermarkStyles = [];
            const errorMessage = watermarkResult.reason instanceof Error ? watermarkResult.reason.message : "未知错误";
            vscode.window.showWarningMessage(`水印样式服务不可用：${errorMessage}`);
        }

        void this.pushImageHostState(settings);
        this.updatePreview();
    }

    async fetchAvailableImageHosts(apiUrl: string, token: string): Promise<ImageHostInfo[]> {
        const signedListUrl = this.buildSignedUrl(apiUrl, "/api/imagehost/list", token);
        const response = await fetch(signedListUrl, { method: "GET" });
        const payload = await this.parseJsonResponse<ImageHostApiErrorPayload & { data?: { hosts?: Array<Record<string, unknown>> } }>(response);

        if (!response.ok || payload.code !== 0) {
            throw new Error(this.buildImageHostApiError("获取图床列表", response, payload));
        }

        const nextHosts = Array.isArray(payload.data?.hosts)
            ? payload.data.hosts.map((host) => {
                const id = typeof host.id === "string" ? host.id : "";
                const name = typeof host.name === "string" ? host.name : id;
                const enabled = host.enabled !== false;
                return { id, name, enabled } as ImageHostInfo;
            }).filter((host) => Boolean(host.id) && host.enabled)
            : [];

        return nextHosts;
    }

    async fetchAvailableWatermarkStyles(apiUrl: string, token: string): Promise<WatermarkStyleInfo[]> {
        const signedListUrl = this.buildSignedUrl(apiUrl, "/api/imagehost/watermark/list", token);
        const response = await fetch(signedListUrl, { method: "GET" });
        const payload = await this.parseJsonResponse<ImageHostApiErrorPayload & { data?: { styles?: Array<Record<string, unknown>> } }>(response);

        if (!response.ok || payload.code !== 0) {
            throw new Error(this.buildImageHostApiError("获取水印样式列表", response, payload));
        }

        return Array.isArray(payload.data?.styles)
            ? payload.data.styles.map((style) => {
                const id = typeof style.id === "string" ? style.id : "";
                const name = typeof style.name === "string" ? style.name : id;
                return { id, name } as WatermarkStyleInfo;
            }).filter((style) => Boolean(style.id))
            : [];
    }

    buildSignedUrl(apiUrl: string, endpoint: string, token: string): string {
        const timestamp = Math.floor(Date.now() / 1000).toString();
        const nonce = randomBytes(20).toString("hex").slice(0, 30);
        const signature = this.generateSignature(token, timestamp, nonce);
        const url = new URL(`${apiUrl}${endpoint}`);
        url.searchParams.set("timestamp", timestamp);
        url.searchParams.set("nonce", nonce);
        url.searchParams.set("signature", signature);
        return url.toString();
    }

    generateSignature(token: string, timestamp: string, nonce: string): string {
        const raw = [token, timestamp, nonce].sort().join("");
        return createHash("sha1").update(raw, "utf8").digest("hex");
    }

    parseMarkdownWithFrontMatter(content: string): ParsedFrontMatter {
        const normalizedContent = content.startsWith("\uFEFF") ? content.slice(1) : content;
        const match = normalizedContent.match(/^---[ \t]*\r?\n((?:[\s\S]*?\r?\n)?)---[ \t]*(?:\r?\n|$)/);
        if (!match) {
            return {
                frontMatter: {},
                body: normalizedContent
            };
        }

        const yamlText = match[1] || "";
        const body = normalizedContent.slice(match[0].length);

        try {
            const parsed = YAML.parse(yamlText);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                return {
                    frontMatter: parsed as Record<string, unknown>,
                    body
                };
            }
        } catch {
            return {
                frontMatter: {},
                body: normalizedContent
            };
        }

        return {
            frontMatter: {},
            body
        };
    }

    buildMarkdownWithFrontMatter(frontMatter: Record<string, unknown>, body: string): string {
        const yamlBody = YAML.stringify(frontMatter).trim();
        if (!yamlBody) {
            return body;
        }
        return `---\n${yamlBody}\n---\n\n${body}`;
    }

    prepareFrontMatterForWrite(content: string, mappingPaths: string[][]) {
        const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
        const text = bom ? content.slice(1) : content;
        const opening = /^---[ \t]*(?:\r?\n|$)/.test(text);
        const match = text.match(/^---[ \t]*\r?\n((?:[\s\S]*?\r?\n)?)---[ \t]*(\r?\n|$)/);
        if (opening && !match) {
            throw new Error("front matter 缺少结束分隔符，未修改文档");
        }
        const document = YAML.parseDocument(match ? match[1] : "");
        if (document.errors.length) {
            throw new Error(`front matter 格式无效：${document.errors[0].message}`);
        }
        if (document.contents && !YAML.isMap(document.contents)) {
            throw new Error("front matter 必须是 YAML 映射，未修改文档");
        }
        for (const path of mappingPaths) {
            for (let i = 1; i <= path.length; i++) {
                const currentPath = path.slice(0, i);
                if (document.hasIn(currentPath)) {
                    const node = document.getIn(currentPath, true);
                    if (!YAML.isMap(node) || node.anchor) {
                        throw new Error(`front matter 中 ${currentPath.join(".")} 不是可安全修改的普通映射，未修改文档`);
                    }
                }
            }
        }
        return { bom, text, match, document };
    }

    updateMarkdownFrontMatter(content: string, frontMatter: Record<string, unknown>): string {
        const prepared = this.prepareFrontMatterForWrite(content, [["mdbp"]]);
        const { document, match, text, bom } = prepared;
        const original = this.toRecord(document.toJS());
        const updateMapping = (previous: Record<string, unknown>, next: Record<string, unknown>, path: string[]) => {
            for (const key of Object.keys(previous)) {
                if (!(key in next)) {
                    const node = document.getIn([...path, key], true);
                    if (YAML.isAlias(node) || (YAML.isNode(node) && "anchor" in node && node.anchor)) {
                        throw new Error(`front matter 中 ${[...path, key].join(".")} 使用了锚点或引用，未修改文档`);
                    }
                    document.deleteIn([...path, key]);
                }
            }
            for (const [key, value] of Object.entries(next)) {
                const nodePath = [...path, key];
                const oldValue = previous[key];
                if (isDeepStrictEqual(oldValue, value)) {
                    continue;
                }
                const node = document.getIn(nodePath, true);
                if (YAML.isAlias(node) || (YAML.isNode(node) && "anchor" in node && node.anchor)) {
                    throw new Error(`front matter 中 ${nodePath.join(".")} 使用了锚点或引用，未修改文档`);
                }
                if (value && typeof value === "object" && !Array.isArray(value) &&
                    oldValue && typeof oldValue === "object" && !Array.isArray(oldValue)) {
                    if (!YAML.isMap(node)) {
                        throw new Error(`front matter 中 ${nodePath.join(".")} 不是普通映射，未修改文档`);
                    }
                    updateMapping(this.toRecord(oldValue), this.toRecord(value), nodePath);
                } else {
                    document.setIn(nodePath, value);
                }
            }
        };
        updateMapping(this.toRecord(original.mdbp), this.toRecord(frontMatter.mdbp), ["mdbp"]);
        const newline = match?.[0].includes("\r\n") || (!match && text.includes("\r\n")) ? "\r\n" : "\n";
        const yamlText = document.toString().replace(/\n/g, newline);
        if (match) {
            const openingLine = match[0].slice(0, match[0].indexOf("\n") + 1);
            const closingLine = match[0].slice(openingLine.length + match[1].length);
            return `${bom}${openingLine}${yamlText}${closingLine}${text.slice(match[0].length)}`;
        }
        return `${bom}---${newline}${yamlText}---${newline}${newline}${text}`;
    }

    getImageHostData(frontMatter: Record<string, unknown>, hostId: string): {
        images: Record<string, UploadedImageInfo>;
        coverRef?: string;
        coverMediaId?: string;
    } {
        if (!hostId) {
            return { images: {} };
        }

        const mdbp = this.toRecord(frontMatter.mdbp);
        const imageHosts = this.toRecord(mdbp.imageHosts);
        const hostData = this.toRecord(imageHosts[hostId]);

        const imagesRaw = this.toRecord(hostData.images);
        const svgConversions = new Map(
            Object.entries(this.toRecord(hostData.svgConversions)).map(([localPath, value]) => [
                this.normalizeLocalKey(localPath), this.toRecord(value)
            ])
        );
        const images: Record<string, UploadedImageInfo> = {};
        Object.entries(imagesRaw).forEach(([localPath, value]) => {
            const normalized = this.normalizeLocalKey(localPath);
            const imageUrl = typeof value === "string" ? value : "";
            if (!imageUrl) {
                return;
            }

            const image: UploadedImageInfo = { imageUrl };
            const conversion = svgConversions.get(normalized);
            if ((conversion?.format === "png" || conversion?.format === "jpg") &&
                typeof conversion.sourceHash === "string" && /^[0-9a-f]{64}$/.test(conversion.sourceHash)) {
                image.svgConversion = { format: conversion.format, sourceHash: conversion.sourceHash };
            }
            images[normalized] = image;
        });

        const coverRef = typeof hostData.coverRef === "string" ? this.normalizeLocalKey(hostData.coverRef) : undefined;
        const coverMediaId = typeof hostData.coverMediaId === "string" ? hostData.coverMediaId : undefined;

        return { images, coverRef, coverMediaId };
    }

    normalizeLocalKey(value: string): string {
        return value.trim().replace(/\\/g, "/");
    }

    toRecord(value: unknown): Record<string, unknown> {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            return {};
        }
        return value as Record<string, unknown>;
    }

    parseAccentColorSettings(value: unknown): AccentColorSettings | undefined {
        const settings = this.toRecord(value);
        const { mode, customColor } = settings;
        if (typeof mode !== "string" ||
            (mode !== "default" && mode !== "custom" && !/^#[0-9a-f]{6}$/i.test(mode)) ||
            typeof customColor !== "string" || !/^#[0-9a-f]{6}$/i.test(customColor)) {
            return undefined;
        }
        return { mode, customColor };
    }

    pushThemeConfigs() {
        const themes = this.loadThemeConfigs();
        const codeThemes = this.loadCodeThemeConfigs();
        const activeThemeId = themes.some(theme => theme.id === this.selectedThemeId)
            ? this.selectedThemeId
            : (themes[0]?.id ?? "default");
        const activeCodeThemeId = codeThemes.some(theme => theme.id === this.selectedCodeThemeId)
            ? this.selectedCodeThemeId
            : "default";

        if (activeThemeId !== this.selectedThemeId) {
            this.persistSelectedTheme(activeThemeId);
        }
        if (activeCodeThemeId !== this.selectedCodeThemeId) {
            this.persistSelectedCodeTheme(activeCodeThemeId);
        }

        this.view.webview.postMessage({
            command: "updateThemes",
            data: {
                themes,
                selectedThemeId: activeThemeId,
                codeThemes,
                selectedCodeThemeId: activeCodeThemeId,
                accentColorSettings: this.accentColorSettings
            }
        });
    }

    loadCodeThemeConfigs(): CodeThemeConfigItem[] {
        const configuration = vscode.workspace.getConfiguration("mdbp");
        const configuredFiles = configuration.get<string[]>("codeThemeConfigFiles", []);
        if (!configuredFiles || configuredFiles.length === 0) {
            return [];
        }

        const themes: CodeThemeConfigItem[] = [];
        configuredFiles.forEach((itemPath, index) => {
            if (!itemPath || !itemPath.trim()) {
                return;
            }

            const absolutePath = this.resolveThemeConfigPath(itemPath.trim());
            if (!absolutePath || !fs.existsSync(absolutePath)) {
                return;
            }

            try {
                const raw = fs.readFileSync(absolutePath, "utf-8");
                const parsed = JSON.parse(raw) as Record<string, unknown>;
                const theme = this.normalizeCodeThemeConfig(parsed, index, path.resolve(absolutePath));
                if (theme) {
                    themes.push(theme);
                }
            } catch {
                return;
            }
        });

        return themes;
    }

    loadThemeConfigs(configuredFiles?: string[]): ThemeConfigItem[] {
        const defaultTheme = this.loadDefaultThemeConfig();
        const configuration = vscode.workspace.getConfiguration("mdbp");
        const builtInFiles = configuration.inspect<string[]>("themeConfigFiles")?.defaultValue ?? [];
        const additionalFiles = configuredFiles ?? configuration.get<string[]>("themeConfigFiles", []);

        const themes: ThemeConfigItem[] = [];
        const defaultThemePath = this.resolveThemeConfigPath(DEFAULT_THEME_RELATIVE_PATH);
        const pathKey = (filePath: string) => {
            const resolved = path.resolve(filePath);
            return process.platform === "win32" ? resolved.toLowerCase() : resolved;
        };
        const seenPaths = new Set(defaultThemePath ? [pathKey(defaultThemePath)] : []);
        const selectedPath = this.selectedThemeId && path.isAbsolute(this.selectedThemeId)
            ? pathKey(this.selectedThemeId)
            : undefined;
        [...builtInFiles, ...(additionalFiles ?? [])].forEach((itemPath, index) => {
            if (!itemPath || !itemPath.trim()) {
                return;
            }

            const absolutePath = this.resolveThemeConfigPath(itemPath.trim());
            if (!absolutePath || !fs.existsSync(absolutePath)) {
                console.warn(`主题配置文件不存在: ${itemPath}`);
                return;
            }

            const resolvedPath = path.resolve(absolutePath);
            const key = pathKey(resolvedPath);
            if (seenPaths.has(key)) {
                return;
            }
            seenPaths.add(key);

            try {
                const raw = fs.readFileSync(absolutePath, "utf-8");
                const parsed = JSON.parse(raw) as Record<string, unknown>;
                const themeId = key === selectedPath ? this.selectedThemeId : resolvedPath;
                const theme = this.normalizeThemeConfig(parsed, index, themeId);
                if (theme) {
                    themes.push(theme);
                }
            } catch (error) {
                console.warn(`读取主题配置失败: ${absolutePath}`, error);
            }
        });

        if (defaultTheme) {
            return [defaultTheme, ...themes];
        }

        return themes;
    }

    loadDefaultThemeConfig(): ThemeConfigItem | undefined {
        const defaultPath = this.resolveThemeConfigPath(DEFAULT_THEME_RELATIVE_PATH);
        if (!defaultPath || !fs.existsSync(defaultPath)) {
            return undefined;
        }

        try {
            const raw = fs.readFileSync(defaultPath, "utf-8");
            const parsed = JSON.parse(raw) as Record<string, unknown>;
            const normalized = this.normalizeThemeConfig(parsed, 0);
            if (!normalized) {
                return undefined;
            }

            return {
                ...normalized,
                id: "default",
                name: normalized.name || "默认"
            };
        } catch {
            return undefined;
        }
    }

    resolveThemeConfigPath(inputPath: string): string | undefined {
        if (path.isAbsolute(inputPath)) {
            return inputPath;
        }

        if (this.currentWorkspacePath) {
            const workspaceFile = path.join(this.currentWorkspacePath, inputPath);
            if (fs.existsSync(workspaceFile)) {
                return workspaceFile;
            }
        }

        const extensionFile = path.join(this.context.extensionPath, inputPath);
        if (fs.existsSync(extensionFile)) {
            return extensionFile;
        }

        return undefined;
    }

    normalizeThemeConfig(config: Record<string, unknown>, index: number, themeId?: string): ThemeConfigItem | undefined {
        const name = typeof config.name === "string" && config.name.trim()
            ? config.name.trim()
            : `主题 ${index + 1}`;

        const previewStyle = this.normalizeStyleMap(config.previewStyle);
        const contentStyle = this.normalizeStyleMap(config.contentStyle);
        const elementStyles = this.normalizeNestedStyleMap(config.elementStyles);
        const contentFontSans = typeof config.contentFontSans === "string" && config.contentFontSans.trim()
            ? config.contentFontSans.trim()
            : undefined;
        const contentFontSerif = typeof config.contentFontSerif === "string" && config.contentFontSerif.trim()
            ? config.contentFontSerif.trim()
            : undefined;
        const fixedCodeFont = typeof config.fixedCodeFont === "string" && config.fixedCodeFont.trim()
            ? config.fixedCodeFont.trim()
            : undefined;
        const defaultFontSize = typeof config.defaultFontSize === "number" && Number.isInteger(config.defaultFontSize) && config.defaultFontSize > 0
            ? config.defaultFontSize
            : undefined;
        if (config.defaultFontSize !== undefined && defaultFontSize === undefined) {
            console.warn(`主题 ${name} 的默认字号无效`);
        }
        const inlineCodeStyle = this.normalizeStyleMap(config.inlineCodeStyle);
        const contentCss = typeof config.contentCss === "string" ? config.contentCss : undefined;

        return {
            id: themeId || `user-theme-${index + 1}`,
            name,
            previewStyle,
            contentStyle,
            elementStyles,
            contentFontSans,
            contentFontSerif,
            defaultFontSize,
            fixedCodeFont,
            inlineCodeStyle,
            contentCss
        };
    }

    normalizeCodeThemeConfig(config: Record<string, unknown>, index: number, themeId?: string): CodeThemeConfigItem | undefined {
        const name = typeof config.name === "string" && config.name.trim()
            ? config.name.trim()
            : `代码主题 ${index + 1}`;

        const blockStyle = this.normalizeStyleMap(config.blockStyle);
        const codeStyle = this.normalizeStyleMap(config.codeStyle);
        const tokenStyles = this.normalizeNestedStyleMap(config.tokenStyles);

        return {
            id: themeId || `code-theme-${index + 1}`,
            name,
            blockStyle,
            codeStyle,
            tokenStyles
        };
    }

    normalizeStyleMap(value: unknown): Record<string, string> | undefined {
        if (!value || typeof value !== "object") {
            return undefined;
        }

        const styleMap: Record<string, string> = {};
        Object.entries(value as Record<string, unknown>).forEach(([key, styleValue]) => {
            if (!key || typeof styleValue !== "string") {
                return;
            }
            styleMap[key] = styleValue;
        });

        return Object.keys(styleMap).length > 0 ? styleMap : undefined;
    }

    normalizeNestedStyleMap(value: unknown): Record<string, Record<string, string>> | undefined {
        if (!value || typeof value !== "object") {
            return undefined;
        }

        const result: Record<string, Record<string, string>> = {};
        Object.entries(value as Record<string, unknown>).forEach(([selector, styleObject]) => {
            if (!selector) {
                return;
            }
            const normalized = this.normalizeStyleMap(styleObject);
            if (normalized) {
                result[selector] = normalized;
            }
        });

        return Object.keys(result).length > 0 ? result : undefined;
    }
    scrollPreview(percentage :number) {
        if (this.isApplyingWebviewScroll) {
            return;
        }
        this.view.webview.postMessage({
            command: "scroll", data: percentage
        });
    }
    scrollEdit(percentage :number) {
        if (typeof percentage !== "number" || !Number.isFinite(percentage)) {
            return;
        }
        const editingEditor = vscode.window.visibleTextEditors.find((editor) =>
            editor.document.fileName === this.currentEditingFilePath && editor.document.languageId === "markdown"
        );
        if (editingEditor === undefined) {
            return;
        }
        const visibleRange = editingEditor.visibleRanges[0];
        if (!visibleRange) {
            return;
        }
        const maxStartLine = Math.max(0, editingEditor.document.lineCount - 1 - (visibleRange.end.line - visibleRange.start.line));
        const scrollLine = Math.round(maxStartLine * Math.min(1, Math.max(0, percentage)));
        const scrollPosition = editingEditor.document.lineAt(scrollLine).range.start;
        this.isApplyingWebviewScroll = true;
        editingEditor.revealRange(new vscode.Range(scrollPosition, scrollPosition), vscode.TextEditorRevealType.AtTop);
        clearTimeout(this.webviewScrollTimer);
        this.webviewScrollTimer = setTimeout(() => {
            this.isApplyingWebviewScroll = false;
        }, 120);
    }
    // 定义接收 vebview 传来的消息的处理函数
    onDidReceiveMessage(message: any) {
        if (!message || typeof message.command !== "string") {
            return;
        }
        switch (message.command) {
            case "scroll":
                this.scrollEdit(message.data);
                break;
            case "selectTheme":
                if (typeof message.data === "string" && message.data.trim()) {
                    this.persistSelectedTheme(message.data.trim());
                }
                break;
            case "selectCodeTheme":
                if (typeof message.data === "string" && message.data.trim()) {
                    this.persistSelectedCodeTheme(message.data.trim());
                    this.pushThemeConfigs();
                    this.updatePreview();
                }
                break;
            case "selectImageHost":
                if (typeof message.data === "string") {
                    this.persistSelectedImageHost(message.data.trim());
                    this.updatePreview();
                }
                break;
            case "selectWatermarkStyle":
                if (typeof message.data === "string") {
                    this.persistSelectedWatermarkStyle(message.data.trim());
                }
                break;
            case "setInlineSvg":
                if (typeof message.data === "boolean") {
                    const mode = message.data ? "inline" : "upload";
                    if (this.svgImageMode !== mode) {
                        this.svgImageMode = mode;
                        this.updatePreview();
                    }
                }
                break;
            case "setSvgImageMode":
                if (message.data !== "upload" && message.data !== "inline" && message.data !== "png" && message.data !== "jpg") {
                    console.warn("收到无效的 SVG 处理方式");
                } else if (this.svgImageMode !== message.data) {
                    this.svgImageMode = message.data;
                    this.updatePreview();
                }
                break;
            case "svgRasterized":
                this.completeSvgConversion(this.toRecord(message.data));
                break;
            case "selectAccentColor": {
                const settings = this.parseAccentColorSettings(message.data);
                if (!settings) {
                    console.warn("收到无效的强调色设置");
                    break;
                }
                this.accentColorSettings = settings;
                void this.context.workspaceState.update(ACCENT_COLOR_STORAGE_KEY, settings).then(undefined, (error: unknown) => {
                    const detail = error instanceof Error ? error.message : String(error);
                    vscode.window.showErrorMessage(`保存强调色设置失败：${detail}`);
                });
                break;
            }
            case "uploadImages":
                if (typeof message.data === "string") {
                    void this.uploadImagesToImageHost(message.data, this.selectedWatermarkStyleId);
                    break;
                }

                const uploadPayload = this.toRecord(message.data);
                void this.uploadImagesToImageHost(
                    typeof uploadPayload.hostId === "string" ? uploadPayload.hostId : "",
                    typeof uploadPayload.watermarkStyleId === "string" ? uploadPayload.watermarkStyleId : ""
                );
                break;
            case "publishWxDraft": {
                const draftPayload = this.toRecord(message.data);
                void this.publishWxDraft(typeof draftPayload.renderedHtml === "string" ? draftPayload.renderedHtml : "");
                break;
            }
            case "msg":
                this.showMessage(message.data.message, message.data.type);
                break;
        }
    }

    persistSelectedTheme(themeId: string) {
        this.selectedThemeId = themeId;
        void this.context.workspaceState.update(SELECTED_THEME_STORAGE_KEY, themeId);
    }

    persistSelectedCodeTheme(themeId: string) {
        this.selectedCodeThemeId = themeId;
        void this.context.workspaceState.update(SELECTED_CODE_THEME_STORAGE_KEY, themeId);
    }

    persistSelectedImageHost(hostId: string) {
        this.selectedImageHostId = hostId;
        void this.context.workspaceState.update(SELECTED_IMAGE_HOST_STORAGE_KEY, hostId);
        void this.pushImageHostState();
    }

    persistSelectedWatermarkStyle(styleId: string) {
        this.selectedWatermarkStyleId = styleId;
        void this.context.workspaceState.update(SELECTED_WATERMARK_STYLE_STORAGE_KEY, styleId).then(undefined, (error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`保存水印选择失败：${message}`);
        });
        void this.pushImageHostState();
    }

    async rasterizeSvg(source: Buffer, format: SvgRasterFormat): Promise<Buffer> {
        if (source.length === 0 || source.length > 16 * 1024 * 1024) {
            throw new Error("SVG 文件为空或超过 16 MB");
        }
        const requestId = randomBytes(16).toString("hex");
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pendingSvgConversions.delete(requestId);
                reject(new Error("SVG 转换超时"));
            }, 30000);
            this.pendingSvgConversions.set(requestId, { format, timer, resolve, reject });
            const fail = (error: unknown) => {
                const pending = this.pendingSvgConversions.get(requestId);
                if (pending) {
                    clearTimeout(pending.timer);
                    this.pendingSvgConversions.delete(requestId);
                    pending.reject(error instanceof Error ? error : new Error(String(error)));
                }
            };
            try {
                void Promise.resolve(this.view.webview.postMessage({
                    command: "rasterizeSvg",
                    data: { requestId, source: source.toString("base64"), format }
                })).then((delivered) => {
                    if (!delivered) {
                        fail(new Error("无法向预览发送 SVG 转换请求"));
                    }
                }, fail);
            } catch (error) {
                fail(error);
            }
        });
    }

    completeSvgConversion(payload: Record<string, unknown>) {
        const requestId = typeof payload.requestId === "string" ? payload.requestId : "";
        const pending = this.pendingSvgConversions.get(requestId);
        if (!pending) {
            return;
        }
        clearTimeout(pending.timer);
        this.pendingSvgConversions.delete(requestId);
        if (typeof payload.error === "string" && payload.error) {
            pending.reject(new Error(payload.error));
            return;
        }
        if (typeof payload.base64 !== "string" || payload.base64.length > 32 * 1024 * 1024 ||
            payload.base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.base64)) {
            pending.reject(new Error("SVG 转换结果无效或过大"));
            return;
        }
        const bytes = Buffer.from(payload.base64, "base64");
        const valid = pending.format === "png"
            ? bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
            : bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        if (!valid) {
            pending.reject(new Error("SVG 转换结果格式无效"));
            return;
        }
        pending.resolve(bytes);
    }

    async uploadImagesToImageHost(hostId: string, watermarkStyleId: string) {
        const activeHostId = hostId || this.selectedImageHostId;
        const svgMode = this.svgImageMode;
        const activeWatermarkStyleId = this.availableWatermarkStyles.some((style) => style.id === watermarkStyleId)
            ? watermarkStyleId
            : "";
        let settings: Awaited<ReturnType<BlogView["getImageHostSettings"]>>;
        try {
            settings = await this.getImageHostSettings();
        } catch {
            this.showMessage("读取图床令牌失败，请检查 VS Code 安全存储", "error");
            this.view.webview.postMessage({ command: "uploading", data: false, success: false });
            return;
        }

        if (!settings.enabled) {
            this.showMessage("请先配置 mdbp.imageHost.apiUrl，并使用“设置图床令牌”命令保存令牌", "warning");
            this.view.webview.postMessage({ command: "uploading", data: false, success: false });
            return;
        }
        if (!activeHostId) {
            this.showMessage("请先选择图床", "warning");
            this.view.webview.postMessage({ command: "uploading", data: false, success: false });
            return;
        }

        const previewDocument = this.getPreviewDocument();
        if (!previewDocument) {
            this.showMessage("未找到可上传的 Markdown 文件", "warning");
            this.view.webview.postMessage({ command: "uploading", data: false, success: false });
            return;
        }

        this.view.webview.postMessage({ command: "uploading", data: true });

        let success = false;
        try {
            const originalContent = previewDocument.getText();
            this.prepareFrontMatterForWrite(originalContent, [
                ["mdbp", "imageHosts", activeHostId, "images"],
                ["mdbp", "imageHosts", activeHostId, "svgConversions"]
            ]);
            const parsed = this.parseMarkdownWithFrontMatter(originalContent);
            const imageHostData = this.getImageHostData(parsed.frontMatter, activeHostId);
            const localImageKeys = this.extractLocalImageKeysFromMarkdown(parsed.body);
            const coverPath = this.extractCoverLocalPath(parsed.frontMatter);
            if (typeof parsed.frontMatter.cover === "string" && this.isSvgPath(parsed.frontMatter.cover)) {
                this.showMessage("不支持 SVG 作为封面，请选择其他格式的封面图片", "warning");
                return;
            }
            if (coverPath) {
                localImageKeys.add(this.normalizeLocalKey(coverPath));
            }

            if (localImageKeys.size === 0) {
                this.showMessage("未找到可上传的本地图片", "warning");
                return;
            }

            const uploadedNow: Array<{ localPath: string; imageUrl: string; mediaId?: string; svgConversion?: SvgConversionInfo }> = [];
            const skipped: string[] = [];
            const failed: string[] = [];
            for (const localPath of localImageKeys) {
                const isSvg = this.isSvgPath(localPath);
                if (svgMode === "inline" && isSvg) {
                    const svgUri = this.resolveLocalImagePath(localPath, previewDocument.fileName);
                    if (!svgUri || !fs.existsSync(svgUri.fsPath)) {
                        failed.push(`${localPath}(文件不存在)`);
                    } else {
                        skipped.push(localPath);
                    }
                    continue;
                }
                const existing = imageHostData.images[localPath];
                if (existing && (!isSvg || (svgMode === "upload" && this.isSvgMappingCurrent(existing, svgMode)))) {
                    skipped.push(localPath);
                    continue;
                }

                const imageUri = this.resolveLocalImagePath(localPath, previewDocument.fileName);
                if (!imageUri || !fs.existsSync(imageUri.fsPath)) {
                    failed.push(`${localPath}(文件不存在)`);
                    continue;
                }

                let uploadResult: { imageUrl: string; mediaId?: string };
                let svgConversion: SvgConversionInfo | undefined;
                try {
                    let converted: { bytes: Buffer; format: SvgRasterFormat } | undefined;
                    if (isSvg && (svgMode === "png" || svgMode === "jpg")) {
                        const source = fs.readFileSync(imageUri.fsPath);
                        const sourceHash = createHash("sha256").update(source).digest("hex");
                        if (existing && this.isSvgMappingCurrent(existing, svgMode, sourceHash)) {
                            skipped.push(localPath);
                            continue;
                        }
                        converted = { bytes: await this.rasterizeSvg(source, svgMode), format: svgMode };
                        svgConversion = { format: svgMode, sourceHash };
                    }
                    uploadResult = await this.uploadSingleImage(
                        settings.apiUrl,
                        settings.token,
                        activeHostId,
                        imageUri.fsPath,
                        activeWatermarkStyleId,
                        converted
                    );
                    if (svgConversion && createHash("sha256").update(fs.readFileSync(imageUri.fsPath)).digest("hex") !== svgConversion.sourceHash) {
                        throw new Error("SVG 在转换或上传期间发生变化，请重新上传");
                    }
                } catch (uploadError) {
                    const uploadErrorMessage = uploadError instanceof Error ? uploadError.message : "未知错误";
                    failed.push(`${localPath}(${uploadErrorMessage})`);
                    continue;
                }

                uploadedNow.push({
                    localPath,
                    imageUrl: uploadResult.imageUrl,
                    mediaId: uploadResult.mediaId,
                    svgConversion
                });
            }

            if (previewDocument.getText() !== originalContent) {
                this.showMessage("上传期间文档已修改，未写入图片映射，请重新上传；已上传的图片可能保留在图床中。", "warning");
                return;
            }
            if (uploadedNow.length === 0 && failed.length === 0) {
                this.showMessage(svgMode === "inline" && skipped.some((image) => this.isSvgPath(image))
                    ? "SVG 已内嵌，其他图片无需上传"
                    : "图片已全部上传，无需重复上传", "success");
                success = true;
                return;
            }
            if (uploadedNow.length === 0) {
                this.showMessage(`上传失败：${failed.join("; ")}`, "warning");
                return;
            }

            try {
                const nextFrontMatter = this.applyUploadedMappingsToFrontMatter(
                    parsed.frontMatter,
                    activeHostId,
                    uploadedNow,
                    coverPath ? this.normalizeLocalKey(coverPath) : ""
                );
                const nextContent = this.updateMarkdownFrontMatter(originalContent, nextFrontMatter);
                await this.replaceDocumentContent(previewDocument, nextContent, originalContent);
            } catch (error) {
                const message = error instanceof Error ? error.message : "未知错误";
                throw new Error(`图片已上传到图床，但无法记录映射：${message}`);
            }
            this.persistSelectedImageHost(activeHostId);
            this.updatePreview();

            const summary = `上传完成：成功 ${uploadedNow.length}，跳过 ${skipped.length}，失败 ${failed.length}`;
            const failedDetail = failed.length > 0 ? `\n失败详情：${failed.join("; ")}` : "";
            this.showMessage(failed.length > 0 ? `${summary}${failedDetail}` : summary, failed.length > 0 ? "warning" : "success");
            success = failed.length === 0;
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : "未知错误";
            this.showMessage(`上传失败：${errorMessage}`, "error");
        } finally {
            this.view.webview.postMessage({ command: "uploading", data: false, success });
        }
    }

    async publishWxDraft(renderedHtml: string) {
        let settings: Awaited<ReturnType<BlogView["getImageHostSettings"]>>;
        try {
            settings = await this.getImageHostSettings();
        } catch {
            this.showMessage("读取图床令牌失败，请检查 VS Code 安全存储", "error");
            return;
        }
        if (!settings.enabled) {
            this.showMessage("请先配置 mdbp.imageHost.apiUrl，并使用“设置图床令牌”命令保存令牌", "warning");
            return;
        }
        if (!this.selectedImageHostId) {
            this.showMessage("请先选择图床", "warning");
            return;
        }

        const previewDocument = this.getPreviewDocument();
        if (!previewDocument) {
            this.showMessage("未找到可上传的 Markdown 文件", "warning");
            return;
        }

        const normalizedHtml = renderedHtml.trim();
        if (!normalizedHtml) {
            this.showMessage("当前预览内容为空，无法上传草稿", "warning");
            return;
        }

        this.view.webview.postMessage({ command: "wxDraftUploading", data: true });

        try {
            const originalContent = previewDocument.getText();
            this.prepareFrontMatterForWrite(originalContent, [["mdbp"]]);
            const parsed = this.parseMarkdownWithFrontMatter(originalContent);
            if (typeof parsed.frontMatter.cover === "string" && this.isSvgPath(parsed.frontMatter.cover)) {
                throw new Error("不支持 SVG 作为封面，请选择其他格式的封面图片");
            }
            const imageHostData = this.getImageHostData(parsed.frontMatter, this.selectedImageHostId);
            const article = this.buildWxDraftArticle(parsed.frontMatter, parsed.body, normalizedHtml, imageHostData.coverMediaId);
            const existingDraftMediaId = this.getWxDraftMediaId(parsed.frontMatter);

            if (existingDraftMediaId) {
                await this.updateWxDraft(settings.apiUrl, settings.token, existingDraftMediaId, article);
                this.showMessage("微信草稿更新成功", "success");
                return;
            }

            const nextDraftMediaId = await this.addWxDraft(settings.apiUrl, settings.token, article);
            try {
                const nextFrontMatter = this.setWxDraftMediaId(parsed.frontMatter, nextDraftMediaId);
                const nextContent = this.updateMarkdownFrontMatter(originalContent, nextFrontMatter);
                await this.replaceDocumentContent(previewDocument, nextContent, originalContent);
            } catch (error) {
                const message = error instanceof Error ? error.message : "未知错误";
                throw new Error(`草稿已创建（media_id: ${nextDraftMediaId}），但无法记录到文档：${message}。请勿重复上传，请手动保存该 media_id`);
            }
            this.updatePreview();
            this.showMessage("微信草稿上传成功", "success");
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : "未知错误";
            this.showMessage(`微信草稿上传失败：${errorMessage}`, "error");
        } finally {
            this.view.webview.postMessage({ command: "wxDraftUploading", data: false });
        }
    }

    async addWxDraft(apiUrl: string, token: string, article: WxDraftArticlePayload): Promise<string> {
        const signedUrl = this.buildSignedUrl(apiUrl, "/api/wx/cgi-bin/draft/add?access_token=ACCESS_TOKEN", token);
        const response = await fetch(signedUrl, {
            method: "POST",
            headers: {
                ["Content-Type"]: "application/json"
            },
            body: JSON.stringify({
                articles: [this.toWxDraftArticleRequest(article)]
            })
        });
        const payload = this.normalizeWxApiResponse(await this.parseJsonResponse<Record<string, unknown>>(response));

        if (!response.ok || typeof payload.mediaId !== "string" || !payload.mediaId.trim()) {
            throw new Error(this.buildWxApiError("新增微信草稿", response, payload));
        }

        return payload.mediaId.trim();
    }

    async updateWxDraft(apiUrl: string, token: string, mediaId: string, article: WxDraftArticlePayload): Promise<void> {
        const signedUrl = this.buildSignedUrl(apiUrl, "/api/wx/cgi-bin/draft/update?access_token=ACCESS_TOKEN", token);
        const response = await fetch(signedUrl, {
            method: "POST",
            headers: {
                ["Content-Type"]: "application/json"
            },
            body: JSON.stringify({
                ["media_id"]: mediaId,
                index: 0,
                articles: this.toWxDraftArticleRequest(article)
            })
        });
        const payload = this.normalizeWxApiResponse(await this.parseJsonResponse<Record<string, unknown>>(response));

        if (!response.ok || payload.errcode !== 0) {
            throw new Error(this.buildWxApiError("更新微信草稿", response, payload));
        }
    }

    async uploadSingleImage(
        apiUrl: string,
        token: string,
        hostId: string,
        absoluteFilePath: string,
        watermarkStyleId?: string,
        converted?: { bytes: Buffer; format: SvgRasterFormat }
    ): Promise<{ imageUrl: string; mediaId?: string }> {
        const signedUploadUrl = this.buildSignedUrl(apiUrl, "/api/imagehost/upload", token);
        const formData = new FormData();
        const fileBlob = converted
            ? new Blob([new Uint8Array(converted.bytes)], { type: converted.format === "png" ? "image/png" : "image/jpeg" })
            : new Blob([fs.readFileSync(absoluteFilePath)]);
        formData.append("hostId", hostId);
        if (watermarkStyleId) {
            formData.append("watermarkStyleId", watermarkStyleId);
        }
        const fileName = converted
            ? `${path.basename(absoluteFilePath).replace(/\.svg$/i, "")}.${converted.format}`
            : path.basename(absoluteFilePath);
        formData.append("file", fileBlob, fileName);

        const response = await fetch(signedUploadUrl, {
            method: "POST",
            body: formData
        });
        const payload = await this.parseJsonResponse<ImageHostApiErrorPayload & {
            data?: {
                success?: boolean;
                imageUrl?: string;
                mediaId?: string;
                imageId?: string;
            };
        }>(response);

        const imageUrl = payload?.data?.imageUrl;
        if (!response.ok || payload.code !== 0 || !payload?.data?.success || !imageUrl) {
            throw new Error(this.buildImageHostApiError("上传图片", response, payload));
        }

        return {
            imageUrl,
            mediaId: payload.data.mediaId ?? payload.data.imageId
        };
    }

    async parseJsonResponse<T>(response: Response): Promise<T> {
        const rawText = await response.text();
        if (!rawText) {
            return {} as T;
        }

        try {
            return JSON.parse(rawText) as T;
        } catch {
            return ({ msg: rawText } as unknown) as T;
        }
    }

    buildImageHostApiError(action: string, response: Response, payload?: ImageHostApiErrorPayload): string {
        const code = typeof payload?.code === "number" ? payload.code : undefined;
        const msg = typeof payload?.msg === "string" && payload.msg.trim() ? payload.msg.trim() : "无错误消息";
        const codeText = code !== undefined ? ` code=${code}` : "";
        return `${action}失败(status=${response.status}${codeText}): ${msg}`;
    }

    buildWxApiError(action: string, response: Response, payload?: WxApiResponsePayload): string {
        const code = typeof payload?.errcode === "number" ? payload.errcode : undefined;
        const msg = typeof payload?.errmsg === "string" && payload.errmsg.trim()
            ? payload.errmsg.trim()
            : (typeof payload?.mediaId === "string" && payload.mediaId.trim() ? "接口返回缺少预期字段" : "无错误消息");
        const codeText = code !== undefined ? ` code=${code}` : "";
        return `${action}失败(status=${response.status}${codeText}): ${msg}`;
    }

    normalizeWxApiResponse(payload: Record<string, unknown>): WxApiResponsePayload {
        return {
            errcode: typeof payload.errcode === "number" ? payload.errcode : undefined,
            errmsg: typeof payload.errmsg === "string" ? payload.errmsg : undefined,
            mediaId: typeof payload.mediaId === "string"
                ? payload.mediaId
                : (typeof payload.media_id === "string" ? payload.media_id : undefined)
        };
    }

    toWxDraftArticleRequest(article: WxDraftArticlePayload): Record<string, unknown> {
        const payload: Record<string, unknown> = {
            title: article.title,
            content: article.content,
            ["thumb_media_id"]: article.thumbMediaId,
            ["need_open_comment"]: article.needOpenComment
        };

        if (article.author) {
            payload.author = article.author;
        }
        if (article.digest) {
            payload.digest = article.digest;
        }

        return payload;
    }

    buildWxDraftArticle(
        frontMatter: Record<string, unknown>,
        markdownBody: string,
        renderedHtml: string,
        coverMediaId?: string
    ): WxDraftArticlePayload {
        const title = typeof frontMatter.title === "string" ? frontMatter.title.trim() : "";
        if (!title) {
            throw new Error("缺少标题，请先在 front matter 中设置 title");
        }
        if (!coverMediaId) {
            throw new Error("缺少封面素材 ID，请先上传封面图并生成 coverMediaId");
        }

        const article: WxDraftArticlePayload = {
            title,
            content: renderedHtml,
            thumbMediaId: coverMediaId,
            needOpenComment: 1
        };

        const author = typeof frontMatter.author === "string" ? frontMatter.author.trim() : "";
        if (author) {
            article.author = author;
        }

        const digest = this.resolveWxDraftDigest(frontMatter, markdownBody);
        if (digest) {
            article.digest = digest;
        }

        return article;
    }

    resolveWxDraftDigest(frontMatter: Record<string, unknown>, markdownBody: string): string | undefined {
        const explicitDigest = typeof frontMatter.digest === "string" ? frontMatter.digest.trim() : "";
        if (explicitDigest) {
            return explicitDigest.slice(0, 128);
        }

        const leadingQuote = this.extractLeadingBlockquoteText(markdownBody);
        if (leadingQuote) {
            return leadingQuote.slice(0, 128);
        }

        const plainText = this.stripMarkdownToPlainText(markdownBody);
        return plainText ? plainText.slice(0, 54) : undefined;
    }

    extractLeadingBlockquoteText(markdownBody: string): string {
        const lines = markdownBody.replace(/\r/g, "").split("\n");
        let started = false;
        const quoteLines: string[] = [];

        for (const line of lines) {
            const trimmed = line.trim();
            if (!started && !trimmed) {
                continue;
            }
            if (!started && trimmed.startsWith(">")) {
                started = true;
            }

            if (!started) {
                break;
            }

            if (!trimmed) {
                quoteLines.push("");
                continue;
            }

            if (!trimmed.startsWith(">")) {
                break;
            }

            quoteLines.push(trimmed.replace(/^>\s?/, ""));
        }

        return quoteLines.join(" ").replace(/\s+/g, " ").trim();
    }

    stripMarkdownToPlainText(markdownBody: string): string {
        return markdownBody
            .replace(/```[\s\S]*?```/g, " ")
            .replace(/`([^`]+)`/g, "$1")
            .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
            .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
            .replace(/<[^>]+>/g, " ")
            .replace(/^#{1,6}\s+/gm, "")
            .replace(/^>\s?/gm, "")
            .replace(/^[-*+]\s+/gm, "")
            .replace(/^\d+\.\s+/gm, "")
            .replace(/[>*_~#-]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    getWxDraftMediaId(frontMatter: Record<string, unknown>): string | undefined {
        const mdbp = this.toRecord(frontMatter.mdbp);
        return typeof mdbp.wxDraftMediaId === "string" && mdbp.wxDraftMediaId.trim()
            ? mdbp.wxDraftMediaId.trim()
            : undefined;
    }

    setWxDraftMediaId(frontMatter: Record<string, unknown>, mediaId: string): Record<string, unknown> {
        const nextFrontMatter: Record<string, unknown> = { ...frontMatter };
        const mdbp = this.toRecord(nextFrontMatter.mdbp);
        nextFrontMatter.mdbp = {
            ...mdbp,
            wxDraftMediaId: mediaId
        };
        return nextFrontMatter;
    }

    renderMarkdown(markdown: string): string {
        const showdown = require("showdown");
        const converter = new showdown.Converter({
            ghCompatibleHeaderId: true,
            simpleLineBreaks: true,
            strikethrough: true,
            tables: true,
            tasklists: true
        });
        return converter.makeHtml(markdown);
    }

    findRenderedImages(html: string): RenderedImage[] {
        const images: RenderedImage[] = [];
        const root = parseFragment(html, { sourceCodeLocationInfo: true });
        const visit = (node: DefaultTreeAdapterMap["node"]) => {
            if ("tagName" in node && node.tagName === "img") {
                const src = node.attrs.find((attribute) => attribute.name === "src");
                const location = node.sourceCodeLocation?.attrs?.src;
                if (src && location) {
                    images.push({ source: src.value, start: location.startOffset, end: location.endOffset });
                }
            }
            if ("childNodes" in node) {
                node.childNodes.forEach(visit);
            }
        };
        visit(root);
        return images;
    }

    replaceImageSource(html: string, image: RenderedImage, source: string): string {
        const escaped = source.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
        return `${html.slice(0, image.start)}src="${escaped}"${html.slice(image.end)}`;
    }

    extractLocalImageKeysFromMarkdown(markdownBody: string): Set<string> {
        return new Set(this.findRenderedImages(this.renderMarkdown(markdownBody))
            .map((image) => image.source.trim())
            .filter((source) => this.isLocalImagePath(source))
            .map((source) => this.normalizeLocalKey(source)));
    }

    isLocalImagePath(imagePath: string): boolean {
        if (!imagePath) {
            return false;
        }
        return !/^(?:(?:https?|ftp|data|vscode-resource|vscode-webview-resource):|\/\/)/i.test(imagePath);
    }

    isSvgPath(imagePath: string): boolean {
        return /\.svg$/i.test(imagePath.trim().split(/[?#]/, 1)[0]);
    }

    isSvgMappingCurrent(image: UploadedImageInfo, mode: SvgImageMode, sourceHash?: string): boolean {
        if (mode === "upload") {
            return !image.svgConversion;
        }
        return (mode === "png" || mode === "jpg") && Boolean(sourceHash) &&
            image.svgConversion?.format === mode && image.svgConversion.sourceHash === sourceHash;
    }

    extractCoverLocalPath(frontMatter: Record<string, unknown>): string | undefined {
        const cover = frontMatter.cover;
        if (typeof cover !== "string") {
            return undefined;
        }

        const normalized = cover.trim();
        if (!normalized || !this.isLocalImagePath(normalized)) {
            return undefined;
        }
        return normalized;
    }

    applyUploadedMappingsToFrontMatter(
        frontMatter: Record<string, unknown>,
        hostId: string,
        uploadedMappings: Array<{ localPath: string; imageUrl: string; mediaId?: string; svgConversion?: SvgConversionInfo }>,
        coverLocalPath: string
    ): Record<string, unknown> {
        const nextFrontMatter: Record<string, unknown> = { ...frontMatter };
        const mdbp = this.toRecord(nextFrontMatter.mdbp);
        const imageHosts = this.toRecord(mdbp.imageHosts);
        const hostData = this.toRecord(imageHosts[hostId]);
        const images = this.toRecord(hostData.images);
        const svgConversions = this.toRecord(hostData.svgConversions);

        const now = new Date().toISOString();

        uploadedMappings.forEach((item) => {
            const normalizedLocal = this.normalizeLocalKey(item.localPath);
            images[normalizedLocal] = item.imageUrl;
            if (item.svgConversion) {
                svgConversions[normalizedLocal] = item.svgConversion;
            } else if (this.isSvgPath(normalizedLocal)) {
                delete svgConversions[normalizedLocal];
            }
        });

        if (coverLocalPath) {
            hostData.coverRef = coverLocalPath;
            const coverImage = uploadedMappings.find((item) => this.normalizeLocalKey(item.localPath) === coverLocalPath);
            if (coverImage?.mediaId) {
                hostData.coverMediaId = coverImage.mediaId;
            }
        }
        hostData.updatedAt = now;

        hostData.images = images;
        if (Object.keys(svgConversions).length > 0) {
            hostData.svgConversions = svgConversions;
        } else {
            delete hostData.svgConversions;
        }
        imageHosts[hostId] = hostData;
        nextFrontMatter.mdbp = {
            ...mdbp,
            imageHosts
        };

        return nextFrontMatter;
    }

    async replaceDocumentContent(document: vscode.TextDocument, content: string, expectedContent: string) {
        if (document.getText() !== expectedContent) {
            throw new Error("文档在操作期间已修改，未写入结果");
        }
        const fullRange = new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length));
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, fullRange, content);
        if (!await vscode.workspace.applyEdit(edit)) {
            throw new Error("编辑器拒绝写入文档");
        }
    }

    highlightCodeBlocksInHtml(html: string): string {
        return html.replace(/<pre><code(?: class="([^"]*)")?>([\s\S]*?)<\/code><\/pre>/g, (_match, classNames = "", encodedCode = "") => {
            const originalClassNames = typeof classNames === "string" ? classNames.trim() : "";
            const language = this.extractCodeLanguage(originalClassNames);
            const code = this.decodeHtmlEntities(encodedCode);

            try {
                const highlighted = language && hljs.getLanguage(language)
                    ? hljs.highlight(code, { language, ignoreIllegals: true }).value
                    : hljs.highlightAuto(code).value;
                const mergedClassNames = ["hljs", originalClassNames].filter(Boolean).join(" ");
                return `<pre data-mdbp-code-block=""><code class="${mergedClassNames}" data-mdbp-code-content="">${highlighted}</code></pre>`;
            } catch {
                return `<pre data-mdbp-code-block=""><code class="${originalClassNames}" data-mdbp-code-content="">${encodedCode}</code></pre>`;
            }
        });
    }

    extractCodeLanguage(classNames: string): string | undefined {
        if (!classNames) {
            return undefined;
        }

        const names = classNames.split(/\s+/).filter(Boolean);
        for (const className of names) {
            const matched = className.match(/^(?:language|lang)-(.+)$/i);
            if (matched && matched[1]) {
                return matched[1].toLowerCase();
            }
        }

        return undefined;
    }

    decodeHtmlEntities(value: string): string {
        return value
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&amp;/g, "&");
    }

    resolveLocalImagePath(imagePath: string, markdownFilePath: string): vscode.Uri | undefined {
        if (path.isAbsolute(imagePath)) {
            return vscode.Uri.file(imagePath);
        }

        if (imagePath.startsWith("/") && this.currentWorkspacePath) {
            return vscode.Uri.file(path.join(this.currentWorkspacePath, imagePath));
        }

        return vscode.Uri.file(path.join(path.dirname(markdownFilePath), imagePath));
    }
    // 消息提示框
    showMessage(message: string, type: string) {
        switch (type) {
            case "error":
                vscode.window.showErrorMessage(message, { modal: true }, "OK");
                break;
            case "warning":
                vscode.window.showWarningMessage(message);
                break;
            default:
                vscode.window.showInformationMessage(message);
        }
    }
}
export { BlogView };