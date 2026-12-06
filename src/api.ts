import { callable } from "@decky/api";
import type { PluginSettings, SetupState, StatusResponse, ThermalBudget, VerifyResponse } from "./types";

export const getSettings = callable<[], PluginSettings>("get_settings");
export const updateSettings = callable<[patch: Partial<PluginSettings>], PluginSettings>("update_settings");
export const getSteamLanguage = callable<[], { language: string }>("get_steam_language");
export const getStatus = callable<[], StatusResponse>("status");
export const verifyFingerprint = callable<[timeoutSeconds: number], VerifyResponse>("verify");
export const cancelVerify = callable<[], { cancelled: boolean }>("cancel");
export const getThermalBudget = callable<[], ThermalBudget>("budget");
export const getDiagnosticsText = callable<[], { report: string }>("get_diagnostics_text");
export const getSetupState = callable<[], SetupState>("get_setup_state");
export const runSetup = callable<[], SetupState>("run_setup");
