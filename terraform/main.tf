provider "cloudflare" {
  api_token = var.cloudflare_api_token != "" ? var.cloudflare_api_token : null
}

locals {
  emails       = sort(distinct([for email in var.access_policy_include_emails : lower(trimspace(email))]))
  workout_host = "${var.pages_project_name}.pages.dev"
  google_id    = var.google_identity_provider_id != "" ? var.google_identity_provider_id : cloudflare_zero_trust_access_identity_provider.google[0].id
}

resource "cloudflare_zero_trust_access_identity_provider" "google" {
  count      = var.google_identity_provider_id == "" ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = "Workout Google"
  type       = "google"

  config {
    client_id     = var.google_oauth_client_id
    client_secret = var.google_oauth_client_secret
  }

  lifecycle {
    precondition {
      condition     = var.google_oauth_client_id != "" && var.google_oauth_client_secret != ""
      error_message = "Provide a Google identity provider ID or configure the Google OAuth client."
    }
  }
}

resource "cloudflare_pages_project" "app" {
  depends_on        = [terraform_data.workout_database_setup]
  account_id        = var.cloudflare_account_id
  name              = var.pages_project_name
  production_branch = "main"

  build_config {
    build_command   = var.pages_build_command
    destination_dir = var.pages_build_output_dir
  }

  source {
    type = "github"
    config {
      owner                         = "sankaritan"
      repo_name                     = "workout-native"
      production_branch             = "main"
      deployments_enabled           = true
      production_deployment_enabled = true
      pr_comments_enabled           = true
      preview_deployment_setting    = "all"
      preview_branch_includes       = ["*"]
    }
  }

  deployment_configs {
    preview {
      compatibility_date = "2026-01-30"
      fail_open          = false
      usage_model        = "standard"
    }
    production {
      compatibility_date = "2026-01-30"
      fail_open          = false
      usage_model        = "standard"
      d1_databases = {
        WORKOUT_DB = cloudflare_d1_database.workouts.id
      }
      environment_variables = {
        WORKOUT_HOST    = local.workout_host
        ACCESS_ISSUER   = "https://${var.access_team_name}.cloudflareaccess.com"
        ACCESS_AUDIENCE = cloudflare_zero_trust_access_application.app.aud
      }
    }
  }
}

resource "cloudflare_zero_trust_access_application" "app" {
  account_id                = var.cloudflare_account_id
  name                      = "Workout Native"
  domain                    = local.workout_host
  type                      = "self_hosted"
  session_duration          = "12h"
  allowed_idps              = [local.google_id]
  auto_redirect_to_identity = true
}

resource "cloudflare_zero_trust_access_policy" "google" {
  depends_on       = [terraform_data.workout_database_setup]
  account_id       = var.cloudflare_account_id
  application_id   = cloudflare_zero_trust_access_application.app.id
  name             = "Allowed Users"
  precedence       = var.access_policy_precedence
  decision         = "allow"
  session_duration = "24h"

  include {
    email = local.emails
  }
}

resource "cloudflare_d1_database" "workouts" {
  account_id = var.cloudflare_account_id
  name       = "${var.pages_project_name}-workouts"
  lifecycle {
    prevent_destroy = true
  }
}

resource "terraform_data" "workout_database_setup" {
  triggers_replace = [
    cloudflare_d1_database.workouts.id,
    sha256(jsonencode(local.emails)),
    filesha256("${path.module}/setup-database.py"),
    sha256(join("", [for name in sort(fileset(path.module, "migrations/*.sql")) :
      "${name}:${filesha256("${path.module}/${name}")}"
    ])),
  ]

  provisioner "local-exec" {
    working_dir = path.module
    command     = "python3 setup-database.py"
    environment = {
      CLOUDFLARE_ACCOUNT_ID = var.cloudflare_account_id
      WORKOUT_DB_ID         = cloudflare_d1_database.workouts.id
      WORKOUT_DB_NAME       = cloudflare_d1_database.workouts.name
      WORKOUT_EMAILS        = sensitive(jsonencode(local.emails))
      WORKOUT_API_TOKEN     = var.cloudflare_api_token
    }
  }
}
