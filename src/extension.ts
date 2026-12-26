import * as vscode from 'vscode';
import { BlogView } from "./BlogPreviewWebview";
import { getImageHostApiUrl, getImageHostSecretKey } from "./imageHostCredentials";

export function activate(context: vscode.ExtensionContext) {
	let blogPreview: BlogView | undefined;

	context.subscriptions.push(
		vscode.commands.registerCommand('mdbp.showView', () => {
			if (!blogPreview || blogPreview.isDisposed) {
				blogPreview = new BlogView(context);
			}
			blogPreview.updatePreview();
		})
	);
	context.subscriptions.push({ dispose: () => blogPreview?.dispose() });
	context.subscriptions.push(
		vscode.commands.registerCommand('mdbp.setImageHostToken', async () => {
			const apiUrl = getImageHostApiUrl();
			if (!apiUrl) {
				void vscode.window.showWarningMessage("请先配置 mdbp.imageHost.apiUrl");
				return;
			}
			const token = await vscode.window.showInputBox({
				prompt: "输入当前图床服务的令牌，令牌将保存在 VS Code 安全存储中",
				password: true,
				ignoreFocusOut: true,
				validateInput: (value) => value.trim() ? undefined : "令牌不能为空"
			});
			if (token === undefined) {
				return;
			}
			if (!token.trim() || apiUrl !== getImageHostApiUrl()) {
				void vscode.window.showWarningMessage("令牌为空或图床服务地址已更改，未保存令牌");
				return;
			}
			try {
				await context.secrets.store(getImageHostSecretKey(apiUrl), token.trim());
				void vscode.window.showInformationMessage("图床令牌已保存到安全存储");
			} catch {
				void vscode.window.showErrorMessage("保存图床令牌失败，请检查 VS Code 安全存储");
			}
		}),
		vscode.commands.registerCommand('mdbp.clearImageHostToken', async () => {
			const apiUrl = getImageHostApiUrl();
			if (!apiUrl) {
				void vscode.window.showWarningMessage("请先配置 mdbp.imageHost.apiUrl");
				return;
			}
			const choice = await vscode.window.showWarningMessage(
				"删除当前图床服务的安全存储令牌？如果旧版明文配置仍然存在，将继续使用该配置。",
				{ modal: true }, "删除"
			);
			if (choice !== "删除") {
				return;
			}
			if (apiUrl !== getImageHostApiUrl()) {
				void vscode.window.showWarningMessage("图床服务地址已更改，未删除令牌");
				return;
			}
			try {
				await context.secrets.delete(getImageHostSecretKey(apiUrl));
				void vscode.window.showInformationMessage("图床令牌已从安全存储删除");
			} catch {
				void vscode.window.showErrorMessage("删除图床令牌失败，请检查 VS Code 安全存储");
			}
		})
	);

	// 向 vscode 注册当前文件发生变化时的回调函数
	context.subscriptions.push(
		vscode.workspace.onDidChangeTextDocument((e: vscode.TextDocumentChangeEvent) => {
			if (!blogPreview || blogPreview.isDisposed || e.contentChanges.length === 0) {
				return;
			}
			if (e.document === blogPreview.getPreviewDocument()) {
				blogPreview.schedulePreviewUpdate();
			}
		})
	);
	// 切换编辑器时更新预览，光标移动不需要重新渲染。
	context.subscriptions.push(
		vscode.window.onDidChangeActiveTextEditor((editor) => {
			if (!blogPreview || blogPreview.isDisposed || !editor) {
				return;
			}
			if (editor.document.languageId === "markdown" && editor.document.fileName !== blogPreview.currentEditingFilePath) {
				blogPreview.updatePreview();
			}
		})
	);
	// 滚动了visibleRanges[0][0].line
	context.subscriptions.push(
		vscode.window.onDidChangeTextEditorVisibleRanges((e: vscode.TextEditorVisibleRangesChangeEvent) => {
			if (!blogPreview || blogPreview.isDisposed || !e.textEditor || e.visibleRanges.length === 0) {
				return;
			}
			if (e.textEditor.document.languageId === "markdown" && e.textEditor.document.fileName === blogPreview.currentEditingFilePath) {
				const visibleRange = e.visibleRanges[0];
				const maxStartLine = Math.max(0, e.textEditor.document.lineCount - 1 - (visibleRange.end.line - visibleRange.start.line));
				const ratio = maxStartLine > 0 ? Math.min(1, visibleRange.start.line / maxStartLine) : 0;
				blogPreview.scrollPreview(ratio);
			}
		})
	);
}

export function deactivate() {}
