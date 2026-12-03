# Deploy the workout app to Cloudflare

Use this checklist to upgrade the existing Pages deployment. **Run Terraform first, then push to `main`.** Terraform creates the database, applies the migrations, and configures Access. The existing GitHub integration publishes the app. [Cloudflare Pages Git integration](https://developers.cloudflare.com/pages/configuration/git-integration/)

## 1. Check the existing Terraform state

Open Terminal and run:

```sh
cd /Users/vojta/git/workout-native
node --version
terraform version
python3 --version
terraform -chdir=terraform init
terraform -chdir=terraform state list
```

Use Node 22.13 or newer, Terraform 1.5 or newer, and Python 3. Confirm the state list includes these three resources:

```text
cloudflare_pages_project.app
cloudflare_zero_trust_access_application.app
cloudflare_zero_trust_access_policy.google
```

If the existing site is running and any of the three resources are missing from the list, stop here. Restore the existing private Terraform state or import the missing resources with the [Cloudflare provider](https://registry.terraform.io/providers/cloudflare/cloudflare/4.52.5/docs). Keep the existing state in place and back it up privately before applying. State and private variable files may contain secrets.

## 2. Edit your existing private variables file

1. Open **Cloudflare Dashboard → Zero Trust → Settings → Team name and domain**. Copy **Team name**. For a team domain of `example-workouts.cloudflareaccess.com`, copy `example-workouts`. [Cloudflare team name instructions](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/generic-oidc/)
2. Open `terraform/terraform.tfvars` in your editor. Keep your existing `cloudflare_account_id`, `pages_project_name`, and any Strava resource settings. Add the following line once, replacing the placeholder:

   ```hcl
   access_team_name = "<your team name>"
   ```

3. Update the existing `access_policy_include_emails` list. Add your personal Gmail address and the Gmail addresses you want to invite. Keep at least one address in the list.
4. Remove `access_application_id`, `access_policy_name`, `access_policy_include_domains`, and `access_policy_precedence` if present.

Make these edits in the private `terraform/terraform.tfvars` file. Keep the tracked Terraform files and the example free of real email addresses and credentials.

## 3. Load a Cloudflare API token

In **Cloudflare Dashboard → My Profile → API Tokens**, use an existing token with the permissions below, or select **Create Token → Custom Token**. Scope the token to the Cloudflare account that owns the workout app.

| Scope | Permission | Access |
| --- | --- | --- |
| Account | Cloudflare Pages | Edit |
| Account | D1 | Edit |
| Account | Access: Apps and Policies | Edit |
| Account | Access: Organizations, Identity Providers, and Groups | Read for looking up an existing Google provider, Edit if Terraform will create one |
| Account | Workers Scripts | Edit |
| Account | Workers KV Storage | Edit |
| Zone | Workers Routes | Edit, only if you already configured a Strava route on a zone |

Load the token in the same Terminal tab you will use for the rest of the checklist. This prompt hides what you paste:

```zsh
read -rs 'CLOUDFLARE_API_TOKEN?Paste Cloudflare API token: '
printf '\n'
export CLOUDFLARE_API_TOKEN
```

If `terraform/terraform.tfvars` contains a `cloudflare_api_token` line, remove that line after loading the working token. A token set in the file takes precedence over the one you just loaded. [Cloudflare token creation](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/), [permission names](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)

## 4. Connect the Google provider

1. In **Cloudflare Dashboard → Zero Trust → Integrations → Identity providers**, look for the Google provider used by Repainter. Reuse it if both apps use the same Zero Trust team.
2. Get the **Cloudflare identity provider ID**. If the dashboard doesn’t show it, run this in Terminal. When prompted, paste the existing `cloudflare_account_id` from your private variables file. The command prints only Google provider names and IDs:

   ```zsh
   read 'WORKOUT_CF_ACCOUNT_ID?Paste cloudflare_account_id: '
   export WORKOUT_CF_ACCOUNT_ID
   python3 - <<'PYTHON'
   import json
   import os
   from urllib.request import Request, urlopen

   account = os.environ["WORKOUT_CF_ACCOUNT_ID"].strip()
   token = os.environ["CLOUDFLARE_API_TOKEN"]
   url = f"https://api.cloudflare.com/client/v4/accounts/{account}/access/identity_providers"
   request = Request(url, headers={"Authorization": f"Bearer {token}"})
   with urlopen(request, timeout=15) as response:
       providers = json.load(response)["result"]
   for provider in providers:
       if provider["type"] == "google":
           print(provider["name"], provider["id"])
   PYTHON
   ```

3. Add the ID next to `access_team_name` in `terraform/terraform.tfvars`:

   ```hcl
   google_identity_provider_id = "<Cloudflare Google provider ID>"
   ```

The provider ID comes from Cloudflare. If the list is empty after checking the correct account, follow [Create a Google provider](#create-a-google-provider) below, then return to step 5. If the command returns HTTP 403, check the account ID and the token’s **Access: Organizations, Identity Providers, and Groups Read** permission. [Cloudflare identity-provider API](https://developers.cloudflare.com/api/resources/zero_trust/subresources/identity_providers/methods/list/)

## 5. Plan and apply

In the same Terminal tab where you loaded the token, check that it is available without displaying it:

```zsh
if [ -n "${CLOUDFLARE_API_TOKEN:-}" ]; then
  print "Cloudflare token is loaded."
else
  print "Cloudflare token is missing. Repeat step 3 in this tab."
fi
```

If Terraform says `must provide exactly one of "api_key", "api_token" or "api_user_service_key"`, repeat the token prompt and export in step 3 in this tab. Then run the check above and rerun the plan. Each new Terminal tab needs its own token export.

If Terraform previously tracked the policy with an application ID, [re-import the existing reusable policy](#fix-access-policy-error-12130) before running the plan. Once the token is loaded, run these from the repo root:

```sh
terraform -chdir=terraform fmt -check
terraform -chdir=terraform validate
terraform -chdir=terraform plan
```

On the first rollout, expect Terraform to create the workout D1 database and run its setup, update the existing Pages project and Access policy, and switch the Strava Worker to its disabled handler. If you created a new Google OAuth client in step 4, Terraform also creates the Google identity provider. **Stop if Terraform proposes deleting or replacing the existing Pages project, Access application, Access policy, or D1 database.**

If the plan matches, run:

```sh
terraform -chdir=terraform apply
```

Review the plan that Terraform displays again. Type `yes` only if it still matches. Wait for **Apply complete!** Then check these two places in the same Cloudflare account:

- **Workers & Pages → your workout Pages project → Settings → Bindings.** Production has a D1 binding named `WORKOUT_DB`. Preview has no D1 binding. [Cloudflare Pages bindings](https://developers.cloudflare.com/pages/functions/bindings/)
- **Zero Trust → Access controls → Applications → Workout Native.** The allowed identity provider is Google, and **Allowed Users** contains your approved Gmail addresses.

Terraform manages those settings. If something is missing, check the apply output before changing it by hand.

## 6. Commit, push, and test

Warn existing users before pushing. After release, the first successful cloud load clears old workout data on that browser. Anyone who wants a copy should export it from the old app before the push. The cloud app starts fresh.

If the feature files are already staged, add the latest guide changes and review the staged filenames. If you haven’t staged the feature, stage the reviewed feature files first. Keep private `terraform.tfvars`, state files, and credentials out of the staged changes.

```sh
git add -- docs/cloud-deployment.md
git status --short --branch
git diff --cached --name-only
```

On `main`, once the staged list matches the release, run:

```sh
git commit -m "Add private workout accounts and cloud sync"
git push origin main
```

1. Open **Cloudflare Dashboard → Workers & Pages → your workout Pages project → Deployments**. Wait for the new production deployment to succeed. If Cloudflare can’t see the repository, reauthorize the Pages GitHub integration for the workout repo, then retry the deployment.
2. Open `https://<your-pages-project-name>.pages.dev` on your phone. Sign in with an approved Gmail account. Create a temporary plan, log a set, and reload. Confirm the set is still there.
3. Sign in with a second approved account in another browser profile. Confirm it starts with its own data. Then try an unapproved account and confirm Cloudflare denies it.
4. On an iOS Home Screen install, repeat sign-in and resume, then log a test set while disconnected and reconnect to check that it syncs.

Existing Strava activities stay in Strava. If a Strava Worker was already deployed, it should now return HTTP 410. [Strava Standard Tier developer subscription requirement](https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428)

## Create a Google provider

Use this only if the Zero Trust team has no Google provider to reuse.

1. Open **Google Cloud Console → Google Auth Platform** in a Google Cloud project you control. Configure the app with an **External** audience. If the app is in **Testing**, add each approved Gmail address under **Audience → Test users**.
2. Go to **Clients → Create client** and choose **Web application**. For **Authorized JavaScript origins**, add `https://<your-team-name>.cloudflareaccess.com`. For **Authorized redirect URIs**, add `https://<your-team-name>.cloudflareaccess.com/cdn-cgi/access/callback`. Replace the placeholder in both URLs with the value saved as `access_team_name`.
3. Copy the Google **client ID** into `terraform/terraform.tfvars` as `google_oauth_client_id`. Leave `google_identity_provider_id` absent.
4. Load the Google **client secret** in the same Terminal tab as the Cloudflare token:

   ```zsh
   read -rs 'TF_VAR_google_oauth_client_secret?Paste Google OAuth client secret: '
   printf '\n'
   export TF_VAR_google_oauth_client_secret
   ```

5. Return to step 5. After applying, open **Zero Trust → Integrations → Identity providers → Workout Google** and use **Test** to check Google sign-in. Keep the client secret in your secret manager for future Terraform runs. [Google setup for Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/)

## Fix authentication error 10000 when creating D1

If `terraform apply` fails on `cloudflare_d1_database.workouts` with `Authentication error (10000)`:

1. In **Cloudflare Dashboard → My Profile → API Tokens**, open the token you use for Terraform. Confirm it has **Account → D1 → Edit**. In **Account Resources**, include the account whose ID is set as `cloudflare_account_id` in `terraform/terraform.tfvars`. Keep the other permissions from step 3. The create database endpoint requires **D1 Write**, which is **D1 Edit** in the dashboard. [D1 create API permissions](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/create/)
2. If you created a replacement token, load it in the same Terminal tab using step 3. Make sure an old `cloudflare_api_token` line in your private variables file or `TF_VAR_cloudflare_api_token` in the shell isn’t overriding it. If switching to `CLOUDFLARE_API_TOKEN`, remove that old line and run `unset TF_VAR_cloudflare_api_token`.
3. Return to step 5 and rerun `terraform plan`. Review the new plan before applying. Keep the Terraform state from the failed apply so Terraform can continue from any changes that completed.

## Fix Access policy error 12130

Cloudflare returns `can not update reusable policies through this endpoint` when Terraform tries to update **Allowed Users** through the application endpoint. Re-import the same policy at account scope so Terraform can update it through the reusable policy endpoint.

1. In **Zero Trust → Access controls → Policies**, confirm **Allowed Users** is reusable and copy its policy ID. In **Applications → Workout Native**, check the attached policies. If the app has additional policies, include their existing IDs in the application's Terraform `policies` list in the same order before applying.
2. Back up the private Terraform state. With the Cloudflare token loaded, replace the two placeholders and run these commands from the repo root. The first command removes the old state entry. The second imports the same Cloudflare policy under the same Terraform address. [Cloudflare provider v4 import formats](https://registry.terraform.io/providers/cloudflare/cloudflare/4.52.5/docs/resources/zero_trust_access_policy#import)

   ```sh
   terraform -chdir=terraform state rm cloudflare_zero_trust_access_policy.google
   terraform -chdir=terraform import cloudflare_zero_trust_access_policy.google 'account/<cloudflare-account-id>/<policy-id>'
   ```

3. Once the import succeeds, run `terraform -chdir=terraform plan`. Check that the policy and application have no planned replacements and that the application keeps its intended policy IDs. Continue with [step 5](#5-plan-and-apply).

## Routine administration

- **Add or remove access.** Edit the private Gmail allowlist and run `terraform apply`. Check with the affected account using an existing browser session and a fresh browser session. Removed users lose API access while their history stays in D1. A disconnected phone may retain an already-open workout until it reconnects or its sign-in expires.
- **Failed apply.** Fix the reported provider, token, or migration issue and apply again. Wrangler records successful migrations. Add a corrective migration after a successful one instead of rewriting it. If the allowlist update fails, check D1 Edit and the Wrangler output for the migration step. The runner suppresses SQL output that could include private addresses. Reapply after fixing the cause and verify using approved and denied sessions.
- **Recovery.** Reuse an earlier compatible Pages deployment if a frontend release fails. Keep D1 and Access in place. Use the [D1 recovery procedure](https://developers.cloudflare.com/d1/reference/time-travel/) for data loss, then run `terraform -chdir=terraform apply -replace=terraform_data.workout_database_setup` to reconcile membership. Restoring the database can restore former memberships and deleted data, so verify the allowlist and any deletions before reopening access. Restoring the frontend cannot recover erased browser storage.
- **Account deletion.** Verify the request, remove the account from the allowlist, and apply. In Cloudflare **Workers & Pages → D1 → the workout database → Console**, select the one account by verified email. Review its ID privately, then delete the matching account row by ID and verify it is absent. Use `DELETE FROM accounts WHERE id = '<verified-account-id>';` with the ID from the private lookup. Foreign keys cascade to the account’s workout records and operation receipts. A reapproved email gets a new ID and queue key, so stale drafts cannot restore deleted data. Time Travel backups may retain historical copies during their retention window.
- **Usage.** Track rows, storage, and Worker requests in the Cloudflare dashboard. [D1 Free has a 500 MB cap per database](https://developers.cloudflare.com/d1/platform/limits/) and [daily read and write quotas](https://developers.cloudflare.com/d1/platform/pricing/). If a quota blocks sync, wait for it to reset and use **Sync now** in Settings. Avoid signing out while pending edits need to be kept.
