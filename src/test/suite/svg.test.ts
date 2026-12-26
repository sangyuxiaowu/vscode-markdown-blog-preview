import * as assert from "assert";
import * as fs from "fs";
import * as http from "http";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { createHash } from "crypto";
import { BlogView } from "../../BlogPreviewWebview";

suite("Inline SVG", () => {
    const root = path.resolve(__dirname, "../../..");
    const svgPath = "icon/markdown-preview-blog-theme-dark.svg";

    test("embeds local SVG only when enabled, before existing image host mappings", () => {
        const messages: Array<{ command: string; data: string }> = [];
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, {
            selectedCodeThemeId: "default",
            selectedImageHostId: "host",
            currentWorkspacePath: root,
            svgImageMode: "upload",
            svgReadErrors: new Set<string>(),
            getPreviewDocument: () => ({
                fileName: path.join(root, "article.md"),
                getText: () => `![description](${svgPath})`
            }),
            getImageHostData: () => ({ images: { [svgPath]: { imageUrl: "https://example.com/image.svg" } } }),
            pushThemeConfigs: () => {},
            pushImageHostState: () => {},
            view: { webview: {
                postMessage: (message: { command: string; data: string }) => messages.push(message),
                asWebviewUri: (uri: vscode.Uri) => uri
            } }
        });

        preview.updatePreview();
        assert.ok(messages[messages.length - 1].data.includes("https://example.com/image.svg"));
        preview.svgImageMode = "inline";
        preview.updatePreview();
        const html = messages[messages.length - 1].data;
        const encoded = html.match(/data-mdbp-inline-svg="([^"]+)"/)?.[1];
        assert.ok(encoded);
        assert.ok(Buffer.from(encoded, "base64").toString("utf8").includes("<svg"));
        assert.ok(!html.includes("https://example.com/image.svg"));
        assert.ok(html.includes('alt="description"'));
    });

    test("skips inline SVG while uploading other images, and rejects SVG covers", async () => {
        const uploaded: string[] = [];
        const messages: Array<{ command: string; data: boolean; success?: boolean }> = [];
        const notices: string[] = [];
        let content = `![svg](${svgPath})\n![png](icon/logo.png)`;
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, {
            selectedImageHostId: "host",
            availableWatermarkStyles: [],
            svgImageMode: "inline",
            currentWorkspacePath: root,
            getImageHostSettings: () => ({ enabled: true, apiUrl: "https://example.com", token: "token" }),
            getPreviewDocument: () => ({ fileName: path.join(root, "article.md"), getText: () => content }),
            uploadSingleImage: async (_api: string, _token: string, _host: string, file: string) => {
                uploaded.push(file);
                return { imageUrl: "https://example.com/image.png" };
            },
            replaceDocumentContent: async () => {},
            persistSelectedImageHost: () => {},
            updatePreview: () => {},
            showMessage: (message: string) => notices.push(message),
            view: { webview: { postMessage: (message: { command: string; data: boolean; success?: boolean }) => messages.push(message) } }
        });

        await preview.uploadImagesToImageHost("host", "");
        assert.deepStrictEqual(uploaded.map((file) => path.basename(file)), ["logo.png"]);
        assert.strictEqual(messages[messages.length - 1].success, true);

        preview.svgImageMode = "upload";
        await preview.uploadImagesToImageHost("host", "");
        assert.deepStrictEqual(uploaded.map((file) => path.basename(file)), [
            "logo.png", "markdown-preview-blog-theme-dark.svg", "logo.png"
        ]);

        content = `---\ncover: ${svgPath}\n---\n![svg](${svgPath})`;
        await preview.uploadImagesToImageHost("host", "");
        assert.strictEqual(uploaded.length, 3);
        assert.ok(notices.some((message) => message.includes("不支持 SVG 作为封面")));
        assert.strictEqual(messages[messages.length - 1].success, false);

        await preview.publishWxDraft("<p>content</p>");
        assert.ok(notices[notices.length - 1].includes("不支持 SVG 作为封面"));

        content = "![missing](missing.svg)";
        preview.svgImageMode = "inline";
        await preview.uploadImagesToImageHost("host", "");
        assert.strictEqual(messages[messages.length - 1].success, false);
        assert.ok(notices[notices.length - 1].includes("文件不存在"));
    });

    test("recognizes SVG paths containing spaces when deciding what to upload", () => {
        const preview: BlogView = Object.create(BlogView.prototype);
        const paths = preview.extractLocalImageKeysFromMarkdown('![svg](<images/my logo.svg> "title")');
        assert.deepStrictEqual([...paths], ["images/my logo.svg"]);
    });

    test("preview avoids a converted mapping when the format or source changes", () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mdbp-preview-"));
        const svgFile = path.join(directory, "diagram.svg");
        const source = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>';
        fs.writeFileSync(svgFile, source);
        try {
            const preview: BlogView = Object.create(BlogView.prototype);
            const messages: Array<{ data: string }> = [];
            const frontMatter = {
                mdbp: { imageHosts: { host: {
                    images: { ["diagram.svg"]: "https://example.com/diagram.png" },
                    svgConversions: { ["diagram.svg"]: { format: "png", sourceHash: createHash("sha256").update(source).digest("hex") } }
                } } }
            };
            const content = preview.buildMarkdownWithFrontMatter(frontMatter, "![图](diagram.svg)");
            Object.assign(preview, {
                svgImageMode: "png",
                selectedImageHostId: "host",
                selectedCodeThemeId: "default",
                svgReadErrors: new Set<string>(),
                currentWorkspacePath: directory,
                getPreviewDocument: () => ({ fileName: path.join(directory, "article.md"), getText: () => content }),
                pushThemeConfigs: () => {},
                pushImageHostState: () => {},
                view: { webview: {
                    postMessage: (message: { data: string }) => messages.push(message),
                    asWebviewUri: (uri: vscode.Uri) => uri
                } }
            });
            preview.updatePreview();
            assert.ok(messages[messages.length - 1].data.includes("https://example.com/diagram.png"));
            preview.svgImageMode = "jpg";
            preview.updatePreview();
            assert.ok(!messages[messages.length - 1].data.includes("https://example.com/diagram.png"));
            preview.svgImageMode = "upload";
            preview.updatePreview();
            assert.ok(!messages[messages.length - 1].data.includes("https://example.com/diagram.png"));
            preview.svgImageMode = "png";
            fs.writeFileSync(svgFile, source.replace('width="10"', 'width="11"'));
            preview.updatePreview();
            assert.ok(!messages[messages.length - 1].data.includes("https://example.com/diagram.png"));
        } finally {
            fs.unlinkSync(svgFile);
            fs.rmdirSync(directory);
        }
    });

    test("reuses only a matching converted image and preserves mappings on failure", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mdbp-raster-"));
        const svgFile = path.join(directory, "diagram.svg");
        fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
        try {
            let content = "![图](diagram.svg)";
            const conversions: string[] = [];
            const uploads: Array<{ file: string; format?: string }> = [];
            const results: Array<{ command: string; success?: boolean }> = [];
            const preview: BlogView = Object.create(BlogView.prototype);
            Object.assign(preview, {
                selectedImageHostId: "host",
                availableWatermarkStyles: [],
                svgImageMode: "png",
                currentWorkspacePath: directory,
                getImageHostSettings: () => ({ enabled: true, apiUrl: "https://example.com", token: "token" }),
                getPreviewDocument: () => ({ fileName: path.join(directory, "article.md"), getText: () => content }),
                rasterizeSvg: async (_source: Buffer, format: string) => {
                    conversions.push(format);
                    return Buffer.from(format);
                },
                uploadSingleImage: async (_api: string, _token: string, _host: string, file: string,
                    _watermark: string, converted?: { bytes: Buffer; format: string }) => {
                    uploads.push({ file, format: converted?.format });
                    return { imageUrl: `https://example.com/${uploads.length}` };
                },
                replaceDocumentContent: async (_document: unknown, next: string) => { content = next; },
                persistSelectedImageHost: () => {},
                updatePreview: () => {},
                showMessage: () => {},
                view: { webview: { postMessage: (message: { command: string; success?: boolean }) => results.push(message) } }
            });

            const mapping = () => preview.getImageHostData(preview.parseMarkdownWithFrontMatter(content).frontMatter, "host").images["diagram.svg"];
            await preview.uploadImagesToImageHost("host", "");
            const firstHash = mapping().svgConversion?.sourceHash;
            assert.strictEqual(mapping().svgConversion?.format, "png");
            assert.deepStrictEqual(uploads, [{ file: vscode.Uri.file(svgFile).fsPath, format: "png" }]);
            assert.ok(content.includes("![图](diagram.svg)"));
            await preview.uploadImagesToImageHost("host", "");
            assert.deepStrictEqual(conversions, ["png"]);

            preview.svgImageMode = "jpg";
            await preview.uploadImagesToImageHost("host", "");
            assert.strictEqual(mapping().svgConversion?.format, "jpg");
            fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="10"></svg>');
            await preview.uploadImagesToImageHost("host", "");
            assert.notStrictEqual(mapping().svgConversion?.sourceHash, firstHash);
            assert.deepStrictEqual(conversions, ["png", "jpg", "jpg"]);

            preview.svgImageMode = "png";
            Object.assign(preview, { rasterizeSvg: async () => { throw new Error("转换失败"); } });
            const beforeFailure = content;
            await preview.uploadImagesToImageHost("host", "");
            assert.strictEqual(content, beforeFailure);
            assert.strictEqual(results[results.length - 1].success, false);

            preview.svgImageMode = "upload";
            await preview.uploadImagesToImageHost("host", "");
            assert.strictEqual(uploads[uploads.length - 1].format, undefined);
            assert.strictEqual(mapping().svgConversion, undefined);

            preview.svgImageMode = "jpg";
            const beforeEdit = content;
            Object.assign(preview, { rasterizeSvg: async () => {
                content += "\n用户新增内容";
                return Buffer.from("jpg");
            } });
            await preview.uploadImagesToImageHost("host", "");
            assert.strictEqual(content, `${beforeEdit}\n用户新增内容`);
            assert.strictEqual(results[results.length - 1].success, false);

            preview.svgImageMode = "png";
            const beforeSourceEdit = content;
            Object.assign(preview, { rasterizeSvg: async () => {
                fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="10"></svg>');
                return Buffer.from("png");
            } });
            await preview.uploadImagesToImageHost("host", "");
            assert.strictEqual(content, beforeSourceEdit);
            assert.strictEqual(results[results.length - 1].success, false);
        } finally {
            fs.unlinkSync(svgFile);
            fs.rmdirSync(directory);
        }
    });

    test("validates SVG conversion responses and reports unavailable previews", async () => {
        const messages: Array<{ data: { requestId: string } }> = [];
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, {
            pendingSvgConversions: new Map(),
            view: { webview: { postMessage: (message: { data: { requestId: string } }) => {
                messages.push(message);
                return Promise.resolve(true);
            } } }
        });
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const converted = preview.rasterizeSvg(Buffer.from("<svg/>"), "png");
        preview.completeSvgConversion({ requestId: messages[0].data.requestId, base64: png.toString("base64") });
        assert.deepStrictEqual(await converted, png);
        const invalid = preview.rasterizeSvg(Buffer.from("<svg/>"), "jpg");
        preview.completeSvgConversion({ requestId: messages[1].data.requestId, base64: png.toString("base64") });
        await assert.rejects(invalid, /格式无效/);
        Object.assign(preview.view.webview, { postMessage: () => Promise.resolve(false) });
        await assert.rejects(preview.rasterizeSvg(Buffer.from("<svg/>"), "png"), /无法向预览发送/);
    });

    test("uploads converted bytes using the matching image filename and MIME type", async () => {
        const received: Buffer[] = [];
        const server = http.createServer((request, response) => {
            const chunks: Buffer[] = [];
            request.on("data", (chunk: Buffer) => chunks.push(chunk));
            request.on("end", () => {
                received.push(Buffer.concat(chunks));
                response.writeHead(200, { ["content-type"]: "application/json" });
                response.end(JSON.stringify({ code: 0, data: { success: true, imageUrl: "https://example.com/image" } }));
            });
        });
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", resolve);
        });
        try {
            const address = server.address();
            assert.ok(address && typeof address !== "string");
            const preview: BlogView = Object.create(BlogView.prototype);
            Object.assign(preview, { buildSignedUrl: () => `http://127.0.0.1:${address.port}/upload` });
            const bytes = Buffer.from([1, 2, 3, 4]);
            for (const format of ["png", "jpg"] as const) {
                await preview.uploadSingleImage("", "", "host", path.join(root, "diagram.svg"), "", { bytes, format });
            }
            assert.match(received[0].toString("latin1"), /filename="diagram\.png"/);
            assert.match(received[0].toString("latin1"), /Content-Type: image\/png/);
            assert.match(received[1].toString("latin1"), /filename="diagram\.jpg"/);
            assert.match(received[1].toString("latin1"), /Content-Type: image\/jpeg/);
            assert.ok(received.every(body => body.includes(bytes)));
        } finally {
            await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        }
    });

    test("converts SVG through the actual preview webview", async function () {
        this.timeout(20000);
        const panel = vscode.window.createWebviewPanel("svgTest", "SVG Test", vscode.ViewColumn.Beside, {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.file(root), vscode.Uri.file(vscode.env.appRoot)]
        });
        const preview: BlogView = Object.create(BlogView.prototype);
        Object.assign(preview, {
            context: { extensionPath: root },
            view: panel,
            pendingSvgConversions: new Map()
        });
        try {
            const ready = new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error("预览初始化超时")), 10000);
                panel.webview.onDidReceiveMessage((message: { command: string; data: unknown }) => {
                    if (message.command === "setSvgImageMode") {
                        clearTimeout(timer);
                        resolve();
                    } else if (message.command === "svgRasterized") {
                        preview.completeSvgConversion(preview.toRecord(message.data));
                    }
                });
            });
            preview.initializeWebviewHtml();
            await ready;
            const source = Buffer.from(
                '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50">' +
                '<defs><marker id="arrow" markerWidth="5" markerHeight="5" refX="4" refY="2" orient="auto">' +
                '<path d="M0 0 L5 2 L0 4z"/></marker><style>.edge{fill:none;stroke:black;marker-end:url(#arrow)}</style></defs>' +
                '<path class="edge" d="M5 25 H90"/></svg>'
            );
            const png = await preview.rasterizeSvg(source, "png");
            const jpg = await preview.rasterizeSvg(source, "jpg");
            assert.deepStrictEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
            assert.deepStrictEqual([...jpg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
        } finally {
            panel.dispose();
        }
    });
});
