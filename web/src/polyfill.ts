import { Buffer } from "buffer";

// web3.js and spl-token expect a global Buffer.
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;
