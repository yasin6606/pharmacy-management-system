# Deploy on Azure (free with Azure for Students)

The app runs on one small Linux server, and its data is in Azure's managed PostgreSQL.

```
Browser → https://pharmacy-….cloudapp.azure.com
            └─ VM (1 GB): Caddy → frontend, backend
                                      └─ Azure Database for PostgreSQL (TLS, only the VM may connect)
```

## Cost

| Resource | Free allowance | Afterwards |
|----------|----------------|------------|
| VM `Standard_B2ats_v2` (2 vCPU, 1 GB) | 750 hours a month for 12 months | Uses credit |
| Disk, 64 GB Premium SSD (P6) | 2 disks for 12 months | Uses credit |
| PostgreSQL Flexible Server `B1ms`, 32 GB | 750 hours a month for 12 months | Uses credit |
| Static public IP address | None | $0.005 an hour, about $44 a year |

- Azure for Students has $100 of credit a year, which covers the IP address.
- The 12-month allowances are only for [new Azure customers](https://azure.microsoft.com/en-us/free/students).
  If you had an Azure account before, the server and database use your credit too, and it may not last the year.
- When the credit runs out, Azure disables the subscription. No card is charged.
- 750 hours cover one server running all month, so do not create a second one of the same size.
- The student offer is for study and non-commercial use. A real pharmacy needs a pay-as-you-go account.

Prices were checked in December 2026: [free services](https://azure.microsoft.com/en-us/free/students),
[IP addresses](https://azure.microsoft.com/en-us/pricing/details/ip-addresses/).

## 1. Publish the images

The server is too small to build the app, so GitHub builds it. The **Container images** workflow runs on every
change to `backend/` or `frontend/` on `main`.

After its first run, make both packages public so that the server can download them. On GitHub, open
**your profile → Packages → package → Package settings → Change visibility → Public** for:

- `pharmacy-management-system-backend`
- `pharmacy-management-system-frontend`

## 2. Deploy

Open [Azure Cloud Shell](https://shell.azure.com), choose **Bash**, and run:

```bash
git clone https://github.com/yasin6606/pharmacy-management-system.git
cd pharmacy-management-system/infrastructure/azure
./deploy.sh regions
```

Student subscriptions may use only a few regions. Pick one from the list, then:

```bash
./deploy.sh deploy italynorth
```

It takes about 15 minutes and ends with the address of the app. If it stops with an error, fix the cause and run
the same command again; it continues from what exists.

## 3. First login

Open the address **straight away** and create the manager account on the setup page. Until you do, anyone who finds
the address can create it.

## Update

After the **Container images** workflow has finished for a new version:

```bash
cd pharmacy-management-system && git pull
infrastructure/azure/deploy.sh update
```

## Logs and settings

SSH is closed. Run commands on the server through Azure:

```bash
az vm run-command invoke -g pharmacy-rg -n pharmacy-vm --command-id RunShellScript \
  --query "value[0].message" -o tsv \
  --scripts "cd /opt/pharmacy && docker compose ps && docker compose logs --tail 50 backend"
```

Settings are in `/opt/pharmacy/.env` on the server. `deploy.sh` keeps the lines you add, such as `TITAK_API_KEY`.

## Backups

Azure backs up the database every day and keeps 7 days. Restoring creates a new server next to the old one:
Portal → the PostgreSQL server → **Restore**.

## Remove everything

This deletes the app, the database **and its backups**:

```bash
az group delete -n pharmacy-rg
```

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `RequestDisallowedByAzure` | The region is not allowed. Use one from `./deploy.sh regions` |
| `SkuNotAvailable` | The region has no `Standard_B2ats_v2` left. Delete the resource group and use another region |
| PostgreSQL is refused in the region | `DB_LOCATION=<other allowed region> ./deploy.sh deploy <region>` |
| `denied` or `unauthorized` while pulling images | Make both packages public (step 1) |
| Certificate error in the first minutes | Wait; Caddy is still requesting it |
