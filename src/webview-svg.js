const DOMPurify = require("dompurify");

(function () {
    const app = window.mdbpApp;
    if (!app) {
        return;
    }

    const reportedErrors = new Set();

    function replaceImage(img) {
        const encoded = img.getAttribute("data-mdbp-inline-svg");
        try {
            const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
            const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
            if (parsed.querySelector("parsererror") || parsed.documentElement.localName !== "svg" ||
                parsed.documentElement.namespaceURI !== "http://www.w3.org/2000/svg") {
                throw new Error("SVG 格式无效");
            }

            const fragment = DOMPurify.sanitize(source, {
                USE_PROFILES: { svg: true, svgFilters: true },
                RETURN_DOM_FRAGMENT: true
            });
            const svg = fragment.querySelector("svg");
            if (!svg) {
                throw new Error("无法安全地解析 SVG");
            }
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

    app.inlineSvg = { replaceImage };
})();
