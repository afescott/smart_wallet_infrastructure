# Wallet UI

Bank embed for the Base slice. The page walks eligibility, wallet-set creation, USDC funding, a mocked Circle receipt, and a same-chain quote that can be signed once.

With no API configured, the page uses a local journal in the browser so the screen can be opened on its own. Set `VITE_API_BASE` to call a real API instead.

From the repository root:

```bash
./start.sh ui
```

Open http://127.0.0.1:5173. `ada` passes the eligibility check. A customer id that starts with `denied-` does not.
