# Deploy on Oracle Cloud Always Free (no cost, no PC left running)

*ฉบับภาษาไทย: [DEPLOY_ORACLE_FREE.th.md](DEPLOY_ORACLE_FREE.th.md)*

This guide puts APEX Aftersales Platform on a free cloud server, so your own computer can be switched off. Dealers open a normal HTTPS web address in their browser.

**Time needed:** about 45 minutes · **Skills needed:** copy and paste · **Cost:** ฿0

| You get | Details |
|---|---|
| Server | Oracle Cloud Always Free: Arm VM, up to 4 CPU / 24 GB RAM, 200 GB disk |
| Address | `https://<your-ip>.sslip.io` (free, automatic HTTPS), or your own domain |
| Runs 24/7 | Starts automatically after reboots; daily backups at 02:15 |

---

## Step 1: Create an Oracle Cloud account

1. Go to **oracle.com/cloud/free** → **Start for free**.
2. **Home Region: choose `Singapore`** (closest to Thailand). *This cannot be changed later.*
3. A credit or debit card is required **for identity verification only**. Always Free resources are not charged.
4. Optional, recommended: once the account is active, choose **Upgrade to Pay As You Go**. Always Free resources stay free. Upgraded accounts are not subject to idle-instance reclamation and usually get server capacity more easily. Also set a **Budget** alert of US$1 (*Billing → Budgets*) so you are emailed if anything ever costs money.

## Step 2: Create the server

*Menu ☰ → Compute → Instances → **Create instance***

| Setting | Choose |
|---|---|
| Name | `foton-service` |
| Image | **Canonical Ubuntu 24.04** (Change image → Ubuntu) |
| Shape | Change shape → **Ampere → VM.Standard.A1.Flex**, **2 OCPUs, 12 GB memory** |
| Networking | *Create new virtual cloud network* · *Public subnet* · **Assign a public IPv4 address: Yes** |
| SSH keys | **Generate a key pair for me** → **Download private key** (keep this file safe) |
| Boot volume | Default (50 GB) |

Press **Create**. After 1–2 minutes the status becomes **Running**. Copy the **Public IP address** (e.g. `129.150.1.2`).

> **"Out of capacity"?** Try a different *Availability domain* (AD-1/2/3), or try again later. As a fallback, choose shape **VM.Standard.E2.1.Micro** (AMD, 1 GB, also free). The installer adds swap so it still works, only more slowly.

## Step 3: Open the web ports

*Instance page → **Subnet** link → **Security Lists** → Default Security List → **Add Ingress Rules***

Add two rules:

| Source CIDR | IP Protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

Do **not** open 5432 (database) or 8080 (application). They stay private by design.

## Step 4: Connect to the server

**Windows 10/11** (nothing to install): open **Terminal** or **PowerShell**:
```powershell
ssh -i "$HOME\Downloads\ssh-key-2026-12-16.key" ubuntu@129.150.1.2
```
(Use your key file name and your IP. Type `yes` the first time.)

If Windows says the key permissions are too open, run this once, then try again:
```powershell
icacls "$HOME\Downloads\ssh-key-2026-12-16.key" /inheritance:r /grant:r "$($env:USERNAME):(R)"
```

**Mac**: Terminal → `chmod 600 ~/Downloads/ssh-key-*.key && ssh -i ~/Downloads/ssh-key-*.key ubuntu@129.150.1.2`

## Step 5: Run the installer

Paste these two lines into the server window:
```bash
curl -fsSL https://raw.githubusercontent.com/chisano168/FOTON-DEALER/main/scripts/deploy/oracle-setup.sh -o setup.sh
sudo bash setup.sh
```

> Until the code is merged into `main`, install from the development branch instead:
> ```bash
> curl -fsSL https://raw.githubusercontent.com/chisano168/FOTON-DEALER/claude/busy-wright-56116g/scripts/deploy/oracle-setup.sh -o setup.sh
> sudo BRANCH=claude/busy-wright-56116g bash setup.sh
> ```

The installer runs for about 10 minutes and ends with:
```
  APEX Aftersales Platform is installed
  Open:      https://129-150-1-2.sslip.io
  Username:  admin
  Password:  xxxxxxxxxxxxxxxx   (shown once — you must change it at first login)
```
**Write down the password now.** It is shown only once.

Using your own domain instead (e.g. `service.yourcompany.co.th`): first create a DNS **A record** pointing to the server IP, then run `sudo DOMAIN=service.yourcompany.co.th bash setup.sh`.

## Step 6: First login

1. Open the address. The HTTPS certificate is issued automatically on the first visit, which may take 1–2 minutes.
2. Choose **Regional / Admin** (Thai: ภูมิภาค / ผู้ดูแล), log in as `admin` and set a new password.
3. Follow the **First configuration** list in [INSTALL.md](INSTALL.md#7-first-configuration-in-the-admin-panel): dealers and PINs, users, settings, model catalog sync.
4. Take a backup (*Admin → Backups*), then run the restore test (Step 8).

---

## Step 7: Everyday operation

| Task | Command (in the server window) |
|---|---|
| Is it running? | `sudo systemctl status foton-service` |
| View logs | `sudo journalctl -u foton-service -f` (Ctrl+C to exit) |
| Restart | `sudo systemctl restart foton-service` |
| **Update to the latest version** | `sudo bash /opt/foton-service/scripts/deploy/oracle-update.sh` |

The update script **backs up the database first**, then updates, rebuilds and restarts.

## Step 8: Backups

- **Automatic:** daily at 02:15 (Bangkok time) to `/var/backups/foton-service`, kept 14 days. Change this in *Admin → Settings*.
- **Prove a backup works** (monthly):
  ```bash
  cd /opt/foton-service
  sudo -u foton bash -c 'set -a; . server/.env; scripts/restore-test.sh "$(ls -t /var/backups/foton-service/foton-db-*.dump | head -1)"'
  ```
  It must end with `RESULT: PASS`.
- **Keep a copy off the server** (weekly). Run this on your own computer:
  ```powershell
  scp -i "$HOME\Downloads\ssh-key-2026-12-16.key" "ubuntu@129.150.1.2:/var/backups/foton-service/*.dump" .
  ```
  First allow the copy with `sudo chmod 755 /var/backups/foton-service && sudo chmod 644 /var/backups/foton-service/*.dump` on the server. Store the files somewhere safe and encrypted, because they contain customer data.

## Good to know

- **No uptime guarantee.** Free cloud services carry no SLA. In practice Oracle VMs run for months without interruption, but plan for occasional maintenance reboots. The app restarts by itself.
- **Idle reclamation (free accounts only).** Oracle may reclaim Always Free instances that stay almost completely idle for 7 days. A system used daily by dealers normally avoids this; upgrading to Pay As You Go (Step 1.4) removes the risk.
- **Address.** `sslip.io` is a free public naming service tied to the server IP. If you ever delete and recreate the server, the IP and the address change. For a permanent, branded address, use your own domain (about ฿400/year).
- **Data location.** Data is stored in Oracle's Singapore region. Under Thailand's PDPA, cross-border storage is allowed with adequate safeguards. Inform your company's legal or IT contact.
- **Security.** Only ports 22 (SSH, key-only), 80 and 443 are reachable. The database and the application listen on the server's internal address only. Keep the SSH key file private.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Browser cannot connect | Check Step 3 (ports 80/443 in the Security List). On the server: `sudo systemctl status caddy` |
| Certificate warning | Wait 2 minutes and reload. Check `sudo journalctl -u caddy -n 50`. Certificates need ports 80 and 443 open |
| "Application did not start" | `sudo journalctl -u foton-service -n 80` and send the output to your support contact |
| Forgot the admin password | Another Super Admin can reset it in *Admin → Users*. Otherwise, on the server: `sudo -u foton bash -c "cd /opt/foton-service && RESET_USERNAME=admin RESET_PASSWORD='<temporary-strong-password>' npm run admin:reset -w server"`. This unlocks the account, ends its sessions, forces a password change at next login and is recorded in the audit log |
