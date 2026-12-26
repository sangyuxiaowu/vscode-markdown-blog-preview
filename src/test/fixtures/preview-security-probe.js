window.addEventListener("load", () => {
    const select = document.getElementById("theme");
    const button = document.getElementById("copy");
    const reference = document.createElement("span");
    reference.style.backgroundColor = "var(--vscode-dropdown-background)";
    document.body.appendChild(reference);
    const initial = getComputedStyle(select).backgroundColor;
    const expected = getComputedStyle(reference).backgroundColor;
    document.documentElement.style.setProperty("--vscode-dropdown-background", "#123456");
    document.documentElement.style.setProperty("--vscode-button-background", "#654321");
    let inlineHandlerBlocked = false;
    document.addEventListener("securitypolicyviolation", (event) => {
        if (event.effectiveDirective === "script-src-attr") {
            inlineHandlerBlocked = true;
        }
    });
    const img = document.createElement("img");
    img.setAttribute("onerror", "window.inlineHandlerExecuted = true");
    img.src = "data:image/png;base64,invalid";
    document.body.appendChild(img);
    const localImage = new Image();
    localImage.src = document.querySelector("[data-local-image]").getAttribute("data-local-image");
    const dataImage = new Image();
    dataImage.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/%3E";
    setTimeout(() => {
        window.mdbpApp.vscode.postMessage({
            command: "themeProbe",
            data: {
                initial,
                expected,
                select: getComputedStyle(select).backgroundColor,
                button: getComputedStyle(button).backgroundColor,
                inlineScriptExecuted: window.inlineScriptExecuted === true,
                inlineHandlerExecuted: window.inlineHandlerExecuted === true,
                inlineHandlerBlocked,
                localImageLoaded: localImage.naturalWidth > 0,
                dataImageLoaded: dataImage.naturalWidth > 0
            }
        });
    }, 200);
});
