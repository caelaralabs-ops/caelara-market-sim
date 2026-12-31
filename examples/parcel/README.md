# Parcel

Parcel is a made-up product for this example. It is a small job queue for Node that stores its jobs in one SQLite file, so there is no server to run.

## Install

```sh
npm install parcel-queue
```

Requires Node 22 or later. It runs on Linux, macOS and Windows.

## Limits

- One process may write at a time. It does not work across several machines.
- A job payload can be at most 64 KB.

## Speed

In our benchmark a laptop handled 4,000 jobs per second. The script is in the bench folder, so you can repeat it.

## Licence

MIT licensed. Jobs stay on your own disk and nothing is sent to us.
