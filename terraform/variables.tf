variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare account ID."
}

variable "pages_project_name" {
  type        = string
  description = "Cloudflare Pages project name."
}

variable "access_application_id" {
  type        = string
  description = "Deprecated. The Access application ID is derived from Terraform."
  default     = ""
}

variable "pages_build_command" {
  type        = string
  description = "Build command for Cloudflare Pages."
  default     = "npm run build:web"
}

variable "pages_build_output_dir" {
  type        = string
  description = "Output directory for Cloudflare Pages build."
  default     = "web-build"
}

variable "access_policy_name" {
  type        = string
  description = "Name for the Access policy."
  default     = "Workouts Google Access"
}

variable "access_policy_precedence" {
  type        = number
  description = "Deprecated. Policy precedence is set by the order of the Access application's policies list."
  default     = 1
}

variable "access_policy_include_emails" {
  type        = list(string)
  description = "List of email addresses allowed by Access policy."
  validation {
    condition = length(var.access_policy_include_emails) > 0 && alltrue([
      for email in var.access_policy_include_emails : can(regex("^[a-z0-9.]+@gmail[.]com$", lower(trimspace(email))))
    ])
    error_message = "Supply at least one personal Gmail address."
  }
}

variable "access_policy_include_domains" {
  type        = list(string)
  description = "List of domains allowed by Access policy."
  default     = []
}

variable "cloudflare_api_token" {
  type        = string
  description = "Cloudflare API token (optional). If empty, the provider will use the CLOUDFLARE_API_TOKEN environment variable."
  default     = ""
  sensitive   = true
}

variable "strava_sync_worker_name" {
  type        = string
  description = "Cloudflare Worker name for Strava sync backend."
  default     = "strava-sync-worker"
}

variable "strava_sync_kv_namespace_title" {
  type        = string
  description = "KV namespace title for Strava sync state."
  default     = "strava_sync_state"
}

variable "strava_sync_route_pattern" {
  type        = string
  description = "Optional route pattern to attach Strava worker (e.g. api.example.com/strava/*)."
  default     = ""
}

variable "strava_sync_zone_id" {
  type        = string
  description = "Optional zone id for worker route. Required when strava_sync_route_pattern is set."
  default     = ""
}

variable "strava_client_id" {
  type        = string
  description = "Strava API client id."
  sensitive   = true
  default     = ""
}

variable "strava_client_secret" {
  type        = string
  description = "Strava API client secret."
  sensitive   = true
  default     = ""
}

variable "strava_redirect_uri" {
  type        = string
  description = "OAuth redirect URI configured in Strava app."
  default     = ""
}

variable "strava_callback_success_url" {
  type        = string
  description = "Optional URL to redirect to after successful OAuth callback."
  default     = ""
}

variable "strava_sync_api_base_url" {
  type        = string
  description = "Public base URL used by frontend for Strava sync API (EXPO_PUBLIC_STRAVA_SYNC_API_BASE_URL)."
  default     = ""
}

variable "access_team_name" {
  type        = string
  description = "Cloudflare Zero Trust team name, without .cloudflareaccess.com."
  validation {
    condition     = can(regex("^[a-z0-9-]+$", var.access_team_name))
    error_message = "Use the Cloudflare Zero Trust team name without a URL or suffix."
  }
}

variable "google_identity_provider_id" {
  type        = string
  default     = ""
  description = "ID of an existing Google identity provider in this Zero Trust organization."
}

variable "google_oauth_client_id" {
  type        = string
  default     = ""
  description = "Google OAuth web client ID, required only when creating the identity provider."
}

variable "google_oauth_client_secret" {
  type        = string
  sensitive   = true
  default     = ""
  description = "Google OAuth web client secret, required only when creating the identity provider."
}
