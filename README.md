# Mammoth wallet infrastructure

A wallet repository for the Base slice. The API is a Rust Axum server. The UI, worker, and journal packages are TypeScript. A customer wallet set is created after a mocked bank eligibility check. The EVM slot is a Base address. Solana and Bitcoin are empty slots on that same set. USDC stays pending until a mocked Circle receipt matches the bank reference. A same-chain swap quote is signed at most once. The worker writes the journal, including pending rows, to MinIO.

Postgres is the record. Redis caches eligibility responses and quote bodies only. MinIO holds the immutable daily export at `journal/YYYY-MM-DD.jsonl`.

## Run

For now this repository starts the wallet UI:

```bash
./start.sh ui
```

`./start.sh` and `./start.sh all` start every component that is in the repo. Today that is only the UI, at http://127.0.0.1:5173. Start the API with `./start.sh api`. The worker can be added to the same script later.

The bank embed is at http://localhost:5173. The API is at http://localhost:3000 and has no endpoints yet. The OpenAPI contract is `apps/api/openapi.yaml`. MinIO console is at http://localhost:9001.

`ada` passes the mock bank check. A customer id that starts with `denied-` does not, and no wallet set is stored.

The worker matches Circle receipts every few seconds. It writes the previous UTC day's export, once, the first time it runs after that day. The object is not replaced.

## Release

Publishing a GitHub release builds one image, writes a Syft SPDX SBOM, scans it with Grype, and cosign-attests the SBOM to the image digest. The image goes to GHCR. The SBOM, attestation, and scan report are stored on the release. The job fails if Grype reports a critical finding after those files are uploaded.

The release job reads `COSIGN_KEY` and `COSIGN_PASSWORD` from repository secrets. The key is not committed.
