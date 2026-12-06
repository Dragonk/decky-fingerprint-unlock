export type LanguagePref = "auto" | "pl" | "en";

export interface PluginSettings {
  enabled: boolean;
  language: LanguagePref;
  use_inhibit: boolean;
  verify_all_fingers: boolean;
  thermal_guard: boolean;
}

export interface ThermalBudget {
  arm_s: number;
  cool_s: number;
  ratio: number;
}

export interface DistroInfo {
  id: string;
  variant_id: string;
  family: string;
  pretty_name: string;
  is_steamos: boolean;
  is_cachyos: boolean;
  is_bazzite: boolean;
}

export interface UsbSensor {
  vid: string;
  pid: string;
  vid_pid: string;
  vendor: string;
  model: string;
  driver: string;
  note: string;
  is_ft9769: boolean;
  manufacturer: string;
  product: string;
  sysfs_path: string;
}

export interface PamServiceStatus {
  service: string;
  exists: boolean;
  enabled: boolean;
  active_file: string | null;
  files: string[];
  has_etc_override: boolean;
}

export interface DiagnosticHint {
  code: string;
  severity: "info" | "warning" | "error";
}

export interface StatusResponse {
  user: string;
  busy: boolean;
  distro: DistroInfo;
  sensors: UsbSensor[];
  binaries: {
    fprintd_verify: string | null;
    fprintd_list: string | null;
    fprintd_enroll: string | null;
    fprintd_daemon: string | null;
    systemd_inhibit: string | null;
  };
  libraries: {
    pam_fprintd: string[];
    libfprint: string[];
  };
  pam: Record<string, PamServiceStatus>;
  has_fprintd_verify: boolean;
  has_fprintd_list: boolean;
  has_inhibit: boolean;
  has_pam_fprintd: boolean;
  has_libfprint: boolean;
  prints: string[];
  enrolled: number;
  list_text: string;
  list_problem?: string;
  budget: ThermalBudget;
  hints: DiagnosticHint[];
  error?: string;
}

export type VerifyResultCode =
  | "match"
  | "no-match"
  | "no-prints"
  | "denied"
  | "device-error"
  | "no-device"
  | "too-hot"
  | "timeout"
  | "cancelled"
  | "busy"
  | "unknown";

export interface VerifyResponse {
  result: VerifyResultCode;
  detail?: string;
  code?: number | null;
  budget?: ThermalBudget;
}

export interface SetupState {
  user: string;
  distro: string;
  fprintd: boolean;
  libfprint: boolean;
  pam_module: boolean;
  pam_sudo: boolean;
  pam_polkit: boolean;
  enrolled: number;
  prints: string[];
  guard: boolean;
  running: boolean;
  step: string;
  log: string;
  error: string;
  setup_present: boolean;
}
