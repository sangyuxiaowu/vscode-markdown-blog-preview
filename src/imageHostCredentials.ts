import { createHash } from "crypto";
import * as vscode from "vscode";

export function getImageHostApiUrl(): string {
    return (vscode.workspace.getConfiguration("mdbp").get<string>("imageHost.apiUrl", "") || "")
        .trim().replace(/\/$/, "");
}

export function getImageHostSecretKey(apiUrl: string): string {
    return `mdbp.imageHost.token.${createHash("sha256").update(apiUrl).digest("hex")}`;
}

export async function resolveImageHostToken(secrets: vscode.SecretStorage, apiUrl: string, legacyToken: string): Promise<string> {
    const stored = apiUrl ? await secrets.get(getImageHostSecretKey(apiUrl)) : undefined;
    return (stored === undefined ? legacyToken : stored).trim();
}

export async function getImageHostSettings(secrets: vscode.SecretStorage) {
    const apiUrl = getImageHostApiUrl();
    const legacy = vscode.workspace.getConfiguration("mdbp").get<string>("imageHost.token", "") || "";
    const token = await resolveImageHostToken(secrets, apiUrl, legacy);
    return { apiUrl, token, enabled: Boolean(apiUrl && token) };
}
