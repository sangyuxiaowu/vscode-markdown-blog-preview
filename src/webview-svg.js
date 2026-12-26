const DOMPurify = require("dompurify");

(function () {
    const app = window.mdbpApp;
    if (!app) {
        return;
    }

    const reportedErrors = new Set();

    function sanitizeSvg(encoded, forRasterization = false) {
        const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
        const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
        if (parsed.querySelector("parsererror") || parsed.documentElement.localName !== "svg" ||
            parsed.documentElement.namespaceURI !== "http://www.w3.org/2000/svg") {
            throw new Error("SVG 格式无效");
        }
        if (forRasterization) {
            if (parsed.querySelector("foreignObject, animate, animateTransform, set")) {
                throw new Error("SVG 包含不支持转换的嵌入内容或动画");
            }
            for (const node of parsed.querySelectorAll("image, use, feImage")) {
                const href = node.getAttribute("href") || node.getAttribute("xlink:href");
                if (href && !href.startsWith("#") && !href.startsWith("data:image/")) {
                    throw new Error("SVG 包含外部图片或引用，请先将其嵌入 SVG");
                }
            }
            const css = [
                ...Array.from(parsed.querySelectorAll("style"), (node) => node.textContent),
                ...Array.from(parsed.querySelectorAll("*"), (node) =>
                    Array.from(node.attributes, (attribute) => attribute.value).join("\n"))
            ].join("\n");
            if (/@import\b/i.test(css)) {
                throw new Error("SVG 包含外部样式，请先将其嵌入 SVG");
            }
            for (const match of css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) {
                if (!match[2].startsWith("#") && !match[2].startsWith("data:image/")) {
                    throw new Error("SVG 包含外部样式资源，请先将其嵌入 SVG");
                }
            }
        }

        const fragment = DOMPurify.sanitize(source, {
            USE_PROFILES: { svg: true, svgFilters: true },
            ADD_TAGS: forRasterization ? ["use"] : [],
            RETURN_DOM_FRAGMENT: true
        });
        const svg = fragment.querySelector("svg");
        if (!svg) {
            throw new Error("无法安全地解析 SVG");
        }
        return svg;
    }

    function replaceImage(img) {
        const encoded = img.getAttribute("data-mdbp-inline-svg");
        try {
            const svg = sanitizeSvg(encoded);
            svg.setAttribute("data-mdbp-inline-svg", "");
            for (const name of ["width", "height"]) {
                if (img.hasAttribute(name)) {
                    svg.setAttribute(name, img.getAttribute(name));
                }
            }
            if (img.style.cssText) {
                svg.style.cssText = `${svg.style.cssText} ${img.style.cssText}`;
            }
            img.classList.forEach((name) => svg.classList.add(name));
            const alt = img.getAttribute("alt");
            if (alt && !svg.hasAttribute("aria-label")) {
                svg.setAttribute("role", "img");
                svg.setAttribute("aria-label", alt);
            }
            img.replaceWith(svg);
        } catch (error) {
            if (!reportedErrors.has(encoded)) {
                reportedErrors.add(encoded);
                const detail = error instanceof Error ? error.message : String(error);
                app.vscode.postMessage({ command: "msg", data: { type: "warning", message: `SVG 内嵌失败：${detail}` } });
            }
        }
    }

    async function rasterizeSvg(encoded, format) {
        if (format !== "png" && format !== "jpg") {
            throw new Error("不支持的 SVG 转换格式");
        }
        const svg = sanitizeSvg(encoded, true);

        const serialized = new XMLSerializer().serializeToString(svg);
        const url = URL.createObjectURL(new Blob([serialized], { type: "image/svg+xml;charset=utf-8" }));
        try {
            const image = new Image();
            await new Promise((resolve, reject) => {
                image.onload = resolve;
                image.onerror = () => reject(new Error("无法渲染 SVG"));
                image.src = url;
            });
            const width = image.naturalWidth;
            const height = image.naturalHeight;
            if (!width || !height || width > 8192 || height > 8192 || width * height > 16000000) {
                throw new Error("SVG 尺寸无效或过大（最大 8192 边长、1600 万像素）");
            }
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext("2d");
            if (!context) {
                throw new Error("无法创建图像转换画布");
            }
            if (format === "jpg") {
                context.fillStyle = "#ffffff";
                context.fillRect(0, 0, width, height);
            }
            context.drawImage(image, 0, 0, width, height);
            const dataUrl = canvas.toDataURL(format === "png" ? "image/png" : "image/jpeg", 0.92);
            const prefix = format === "png" ? "data:image/png;base64," : "data:image/jpeg;base64,";
            if (!dataUrl.startsWith(prefix)) {
                throw new Error("生成图片失败");
            }
            return dataUrl.slice(prefix.length);
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    app.svgImages = { replaceImage, rasterizeSvg };
})();
