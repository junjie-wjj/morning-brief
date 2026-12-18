module.exports=[(()=>{"use strict";return["[turbopack-node]/transforms/transforms.ts [webpack_loaders] (ecmascript)",((__turbopack_context__) => {


/**
 * Shared utilities for our 2 transform implementations.
 */ __turbopack_context__.s([
    "getReadEnvVariables",
    ()=>getReadEnvVariables
]);
// Patch process.env to track which env vars are read
const originalEnv = process.env;
const readEnvVars = new Set();
process.env = new Proxy(originalEnv, {
    get (target, prop) {
        if (typeof prop === 'string') {
            // We register the env var as dependency on the
            // current transform and all future transforms
            // since the env var might be cached in module scope
            // and influence them all
            readEnvVars.add(prop);
        }
        return Reflect.get(target, prop);
    },
    set (target, prop, value) {
        return Reflect.set(target, prop, value);
    }
});
function getReadEnvVariables() {
    return Array.from(readEnvVars);
}
}),"[turbopack-node]/transforms/webpack-loaders-runtime.ts [webpack_loaders] (ecmascript)",((__turbopack_context__) => {


__turbopack_context__.s([
    "evaluateBundle",
    ()=>evaluateBundle
]);
/**
 * In-memory CJS module evaluator for importModule bundles.
 *
 * The Rust side generates a full Node.js bundle (runtime + module chunks + entry
 * chunk) and sends the chunk code via IPC. This evaluator loads them in memory
 * using vm.compileFunction, wiring up a minimal CJS require that resolves
 * relative paths against an in-memory chunk map and delegates external packages
 * to the real Node.js require.
 */ var __TURBOPACK__imported__module__$5b$externals$5d2f$module__$5b$external$5d$__$28$module$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/module [external] (module, cjs)");
var __TURBOPACK__imported__module__$5b$externals$5d2f$fs__$5b$external$5d$__$28$fs$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/fs [external] (fs, cjs)");
var __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/path [external] (path, cjs)");
var __TURBOPACK__imported__module__$5b$externals$5d2f$stream__$5b$external$5d$__$28$stream$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/stream [external] (stream, cjs)");
var __TURBOPACK__imported__module__$5b$externals$5d2f$vm__$5b$external$5d$__$28$vm$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/vm [external] (vm, cjs)");
;
;
;
;
;
// Create a real Node.js require function rooted at the project directory.
// This bypasses Turbopack's module analysis (which can't handle dynamic
// require calls) while still resolving npm packages correctly.
const nodeRequire = (0, __TURBOPACK__imported__module__$5b$externals$5d2f$module__$5b$external$5d$__$28$module$2c$__cjs$29$__["createRequire"])(process.cwd() + '/');
function evaluateBundle(result) {
    const chunkMap = new Map();
    const binaryMap = new Map();
    for (const chunk of result.chunks){
        if (chunk.code != null) {
            chunkMap.set('/' + chunk.path, chunk.code);
        }
        if (chunk.binary != null) {
            binaryMap.set('/' + chunk.path, Buffer.from(chunk.binary, 'base64'));
        }
    }
    // Patched fs module that intercepts reads of in-memory binary assets.
    // The Node.js runtime's WASM loader uses createReadStream() to load .wasm
    // files from disk; we need to redirect those reads to our in-memory buffers.
    let patchedFs;
    if (binaryMap.size > 0) {
        patchedFs = Object.create(__TURBOPACK__imported__module__$5b$externals$5d2f$fs__$5b$external$5d$__$28$fs$2c$__cjs$29$__["default"]);
        patchedFs.createReadStream = (filePath, ...args)=>{
            const buf = binaryMap.get(filePath);
            if (buf) {
                return __TURBOPACK__imported__module__$5b$externals$5d2f$stream__$5b$external$5d$__$28$stream$2c$__cjs$29$__["Readable"].from(buf);
            }
            return __TURBOPACK__imported__module__$5b$externals$5d2f$fs__$5b$external$5d$__$28$fs$2c$__cjs$29$__["default"].createReadStream(filePath, ...args);
        };
    }
    const moduleCache = new Map();
    function inMemoryRequire(fromPath, request) {
        let resolved;
        if (request.startsWith('/')) {
            resolved = request;
        } else if (request.startsWith('./') || request.startsWith('../')) {
            resolved = __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].resolve(__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].dirname(fromPath), request);
        } else {
            // Intercept 'fs' to return the patched version when binary
            // assets are present (needed for WASM loading)
            if (request === 'fs' && patchedFs) {
                return patchedFs;
            }
            // External package — use the real Node.js require
            return nodeRequire(request);
        }
        const cached = moduleCache.get(resolved);
        if (cached) return cached.exports;
        const code = chunkMap.get(resolved);
        if (!code) {
            throw new Error(`importModule: chunk not found: ${resolved} (required from ${fromPath})`);
        }
        const mod = {
            exports: {}
        };
        moduleCache.set(resolved, mod);
        const localRequire = (req)=>inMemoryRequire(resolved, req);
        localRequire.resolve = nodeRequire.resolve;
        const fn = __TURBOPACK__imported__module__$5b$externals$5d2f$vm__$5b$external$5d$__$28$vm$2c$__cjs$29$__["default"].compileFunction(code, [
            'module',
            'exports',
            'require',
            '__filename',
            '__dirname'
        ], {
            filename: resolved
        });
        fn(mod, mod.exports, localRequire, resolved, __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].dirname(resolved));
        return mod.exports;
    }
    return inMemoryRequire('/', '/' + result.entryPath);
}
}),"[turbopack-node]/transforms/webpack-loaders-utils.ts [webpack_loaders] (ecmascript)",((__turbopack_context__) => {


__turbopack_context__.s([
    "absolutify",
    ()=>absolutify,
    "contextify",
    ()=>contextify,
    "createHash",
    ()=>createHash
]);
var __TURBOPACK__imported__module__$5b$externals$5d2f$crypto__$5b$external$5d$__$28$crypto$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/crypto [external] (crypto, cjs)");
var __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/path [external] (path, cjs)");
;
;
const WINDOWS_ABS_PATH_REGEXP = /^[a-zA-Z]:[\\/]/;
function relativePathToRequest(relativePath) {
    if (relativePath === '') return './.';
    if (relativePath === '..') return '../.';
    if (relativePath.startsWith('../')) return relativePath;
    return `./${relativePath}`;
}
// Matches webpack's lib/util/identifier.js, including regexp-like requests.
function absoluteToRequest(context, request) {
    const windows = WINDOWS_ABS_PATH_REGEXP.test(request);
    if (!windows && request[0] !== '/') return request;
    if (!windows && request.length > 1 && request.endsWith('/')) return request;
    const queryIndex = request.indexOf('?');
    const resource = queryIndex === -1 ? request : request.slice(0, queryIndex);
    let relative = windows ? __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].win32.relative(context, resource) : __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].posix.relative(context, resource);
    if (!windows || !WINDOWS_ABS_PATH_REGEXP.test(relative)) {
        relative = relativePathToRequest(windows ? relative.replace(/\\/g, '/') : relative);
    }
    return relative + (queryIndex === -1 ? '' : request.slice(queryIndex));
}
function contextify(context, request) {
    return request.split('!').map((part)=>absoluteToRequest(context, part)).join('!');
}
function absolutify(context, request) {
    return request.split('!').map((part)=>part.startsWith('./') || part.startsWith('../') ? __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].join(context, part) : part).join('!');
}
// webpack's wasm hash encodes at most this many characters per memory page.
const MAX_SHORT_STRING = Math.floor((65536 - 64) / 4) & ~3;
// webpack batches consecutive unencoded strings before converting to bytes.
// This also preserves surrogate pairs split across update calls.
class BatchedHash {
    hash;
    string;
    encoding;
    constructor(hash){
        this.hash = hash;
        this.string = undefined;
        this.encoding = undefined;
    }
    update(data, inputEncoding) {
        if (this.string !== undefined) {
            if (typeof data === 'string' && inputEncoding === this.encoding && this.string.length + data.length < MAX_SHORT_STRING) {
                this.string += data;
                return this;
            }
            this.flush();
        }
        if (typeof data === 'string' && data.length < MAX_SHORT_STRING && (!inputEncoding || !inputEncoding.startsWith('ba'))) {
            this.string = data;
            this.encoding = inputEncoding;
        } else this.append(data, inputEncoding);
        return this;
    }
    append(data, encoding) {
        if (typeof data === 'string') {
            do {
                this.hash.update(Buffer.from(data.slice(0, MAX_SHORT_STRING), encoding));
                data = data.slice(MAX_SHORT_STRING);
            }while (data.length > 0)
        } else this.hash.update(data);
    }
    flush() {
        if (this.string !== undefined) {
            this.append(this.string, this.encoding);
            this.string = undefined;
        }
    }
    digest(encoding) {
        this.flush();
        const result = this.hash.digest();
        return encoding && encoding !== 'binary' ? result.toString(encoding) : result;
    }
}
class IncrementalHash {
    blockSize;
    buffer;
    buffered;
    length;
    constructor(blockSize){
        this.blockSize = blockSize;
        this.buffered = 0;
        this.length = 0;
        this.buffer = Buffer.alloc(blockSize);
    }
    update(input) {
        this.length += input.length;
        let offset = 0;
        if (this.buffered > 0) {
            const take = Math.min(this.blockSize - this.buffered, input.length);
            input.copy(this.buffer, this.buffered, 0, take);
            this.buffered += take;
            offset = take;
            if (this.buffered < this.blockSize) return;
            this.processBlock(this.buffer, 0);
            this.buffered = 0;
        }
        const end = input.length - (input.length - offset) % this.blockSize;
        if (offset < end) this.processBlocks(input, offset, end);
        offset = end;
        if (offset < input.length) {
            input.copy(this.buffer, 0, offset);
            this.buffered = input.length - offset;
        }
    }
    processBlocks(input, offset, end) {
        for(; offset < end; offset += this.blockSize)this.processBlock(input, offset);
    }
}
// Matches the observable behavior of webpack's BulkUpdateDecorator.
class BulkHash {
    factory;
    hash;
    buffer;
    constructor(factory){
        this.factory = factory;
        this.hash = undefined;
        this.buffer = '';
    }
    update(data, inputEncoding) {
        if (inputEncoding !== undefined || typeof data !== 'string' || data.length > 2000) {
            const hash = this.hash ??= this.factory();
            if (this.buffer.length > 0) {
                hash.update(this.buffer);
                this.buffer = '';
            }
            hash.update(data, inputEncoding);
        } else {
            this.buffer += data;
            if (this.buffer.length > 2000) {
                ;
                (this.hash ??= this.factory()).update(this.buffer);
                this.buffer = '';
            }
        }
        return this;
    }
    digest(encoding) {
        const hash = this.hash ??= this.factory();
        if (this.buffer.length > 0) hash.update(this.buffer);
        const result = hash.digest(encoding);
        return typeof result === 'string' ? result : result.toString();
    }
}
// RFC 1320. Unrolled rounds avoid per-block allocations and round dispatch.
class Md4Hash extends IncrementalHash {
    a = 0x67452301;
    b = 0xefcdab89 | 0;
    c = 0x98badcfe | 0;
    d = 0x10325476;
    words = new Int32Array(16);
    constructor(){
        super(64);
    }
    processBlock(input, offset) {
        this.processBlocks(input, offset, offset + 64);
    }
    processBlocks(input, offset, end) {
        const x = this.words;
        let a = this.a | 0, b = this.b | 0, c = this.c | 0, d = this.d | 0;
        for(; offset < end; offset += 64){
            for(let i = 0; i < 16; i++){
                const wordOffset = offset + i * 4;
                x[i] = input[wordOffset] | input[wordOffset + 1] << 8 | input[wordOffset + 2] << 16 | input[wordOffset + 3] << 24;
            }
            const previousA = a, previousB = b, previousC = c, previousD = d;
            a = a + (b & c | ~b & d) + x[0] | 0;
            a = a << 3 | a >>> 29;
            d = d + (a & b | ~a & c) + x[1] | 0;
            d = d << 7 | d >>> 25;
            c = c + (d & a | ~d & b) + x[2] | 0;
            c = c << 11 | c >>> 21;
            b = b + (c & d | ~c & a) + x[3] | 0;
            b = b << 19 | b >>> 13;
            a = a + (b & c | ~b & d) + x[4] | 0;
            a = a << 3 | a >>> 29;
            d = d + (a & b | ~a & c) + x[5] | 0;
            d = d << 7 | d >>> 25;
            c = c + (d & a | ~d & b) + x[6] | 0;
            c = c << 11 | c >>> 21;
            b = b + (c & d | ~c & a) + x[7] | 0;
            b = b << 19 | b >>> 13;
            a = a + (b & c | ~b & d) + x[8] | 0;
            a = a << 3 | a >>> 29;
            d = d + (a & b | ~a & c) + x[9] | 0;
            d = d << 7 | d >>> 25;
            c = c + (d & a | ~d & b) + x[10] | 0;
            c = c << 11 | c >>> 21;
            b = b + (c & d | ~c & a) + x[11] | 0;
            b = b << 19 | b >>> 13;
            a = a + (b & c | ~b & d) + x[12] | 0;
            a = a << 3 | a >>> 29;
            d = d + (a & b | ~a & c) + x[13] | 0;
            d = d << 7 | d >>> 25;
            c = c + (d & a | ~d & b) + x[14] | 0;
            c = c << 11 | c >>> 21;
            b = b + (c & d | ~c & a) + x[15] | 0;
            b = b << 19 | b >>> 13;
            a = a + (b & c | b & d | c & d) + x[0] + 0x5a827999 | 0;
            a = a << 3 | a >>> 29;
            d = d + (a & b | a & c | b & c) + x[4] + 0x5a827999 | 0;
            d = d << 5 | d >>> 27;
            c = c + (d & a | d & b | a & b) + x[8] + 0x5a827999 | 0;
            c = c << 9 | c >>> 23;
            b = b + (c & d | c & a | d & a) + x[12] + 0x5a827999 | 0;
            b = b << 13 | b >>> 19;
            a = a + (b & c | b & d | c & d) + x[1] + 0x5a827999 | 0;
            a = a << 3 | a >>> 29;
            d = d + (a & b | a & c | b & c) + x[5] + 0x5a827999 | 0;
            d = d << 5 | d >>> 27;
            c = c + (d & a | d & b | a & b) + x[9] + 0x5a827999 | 0;
            c = c << 9 | c >>> 23;
            b = b + (c & d | c & a | d & a) + x[13] + 0x5a827999 | 0;
            b = b << 13 | b >>> 19;
            a = a + (b & c | b & d | c & d) + x[2] + 0x5a827999 | 0;
            a = a << 3 | a >>> 29;
            d = d + (a & b | a & c | b & c) + x[6] + 0x5a827999 | 0;
            d = d << 5 | d >>> 27;
            c = c + (d & a | d & b | a & b) + x[10] + 0x5a827999 | 0;
            c = c << 9 | c >>> 23;
            b = b + (c & d | c & a | d & a) + x[14] + 0x5a827999 | 0;
            b = b << 13 | b >>> 19;
            a = a + (b & c | b & d | c & d) + x[3] + 0x5a827999 | 0;
            a = a << 3 | a >>> 29;
            d = d + (a & b | a & c | b & c) + x[7] + 0x5a827999 | 0;
            d = d << 5 | d >>> 27;
            c = c + (d & a | d & b | a & b) + x[11] + 0x5a827999 | 0;
            c = c << 9 | c >>> 23;
            b = b + (c & d | c & a | d & a) + x[15] + 0x5a827999 | 0;
            b = b << 13 | b >>> 19;
            a = a + (b ^ c ^ d) + x[0] + 0x6ed9eba1 | 0;
            a = a << 3 | a >>> 29;
            d = d + (a ^ b ^ c) + x[8] + 0x6ed9eba1 | 0;
            d = d << 9 | d >>> 23;
            c = c + (d ^ a ^ b) + x[4] + 0x6ed9eba1 | 0;
            c = c << 11 | c >>> 21;
            b = b + (c ^ d ^ a) + x[12] + 0x6ed9eba1 | 0;
            b = b << 15 | b >>> 17;
            a = a + (b ^ c ^ d) + x[2] + 0x6ed9eba1 | 0;
            a = a << 3 | a >>> 29;
            d = d + (a ^ b ^ c) + x[10] + 0x6ed9eba1 | 0;
            d = d << 9 | d >>> 23;
            c = c + (d ^ a ^ b) + x[6] + 0x6ed9eba1 | 0;
            c = c << 11 | c >>> 21;
            b = b + (c ^ d ^ a) + x[14] + 0x6ed9eba1 | 0;
            b = b << 15 | b >>> 17;
            a = a + (b ^ c ^ d) + x[1] + 0x6ed9eba1 | 0;
            a = a << 3 | a >>> 29;
            d = d + (a ^ b ^ c) + x[9] + 0x6ed9eba1 | 0;
            d = d << 9 | d >>> 23;
            c = c + (d ^ a ^ b) + x[5] + 0x6ed9eba1 | 0;
            c = c << 11 | c >>> 21;
            b = b + (c ^ d ^ a) + x[13] + 0x6ed9eba1 | 0;
            b = b << 15 | b >>> 17;
            a = a + (b ^ c ^ d) + x[3] + 0x6ed9eba1 | 0;
            a = a << 3 | a >>> 29;
            d = d + (a ^ b ^ c) + x[11] + 0x6ed9eba1 | 0;
            d = d << 9 | d >>> 23;
            c = c + (d ^ a ^ b) + x[7] + 0x6ed9eba1 | 0;
            c = c << 11 | c >>> 21;
            b = b + (c ^ d ^ a) + x[15] + 0x6ed9eba1 | 0;
            b = b << 15 | b >>> 17;
            a = previousA + a | 0;
            b = previousB + b | 0;
            c = previousC + c | 0;
            d = previousD + d | 0;
        }
        this.a = a;
        this.b = b;
        this.c = c;
        this.d = d;
    }
    digest() {
        const length = this.length;
        this.buffer[this.buffered] = 0x80;
        this.buffer.fill(0, this.buffered + 1);
        if (this.buffered >= 56) {
            this.processBlock(this.buffer, 0);
            this.buffer.fill(0);
        }
        this.buffer.writeUInt32LE(length * 8 >>> 0, 56);
        this.buffer.writeUInt32LE(Math.floor(length / 0x20000000), 60);
        this.processBlock(this.buffer, 0);
        const result = Buffer.allocUnsafe(16);
        result.writeInt32LE(this.a, 0);
        result.writeInt32LE(this.b, 4);
        result.writeInt32LE(this.c, 8);
        result.writeInt32LE(this.d, 12);
        return result;
    }
}
// Unsigned 64-bit arithmetic using two 32-bit words, without BigInt or per-step
// allocations. Split multiplication into 16-bit limbs to keep carries exact.
class Uint64 {
    low;
    high;
    constructor(low = 0, high = 0){
        this.low = low | 0;
        this.high = high | 0;
    }
    set(low, high) {
        this.low = low | 0;
        this.high = high | 0;
        return this;
    }
    add(low, high) {
        const sum = (this.low >>> 0) + (low >>> 0);
        this.high = this.high + high + (sum >= 0x100000000 ? 1 : 0) | 0;
        this.low = sum | 0;
        return this;
    }
    multiply(low, high) {
        const a = this.low >>> 0, b = low >>> 0;
        const a0 = a & 65535, a1 = a >>> 16, b0 = b & 65535, b1 = b >>> 16;
        const carry = Math.floor(((a0 * b0 >>> 16) + a1 * b0 + a0 * b1) / 65536);
        this.high = Math.imul(this.high, low) + Math.imul(this.low, high) + a1 * b1 + carry | 0;
        this.low = Math.imul(this.low, low);
        return this;
    }
    rotate(bits) {
        const low = this.low, high = this.high;
        this.low = low << bits | high >>> 32 - bits;
        this.high = high << bits | low >>> 32 - bits;
        return this;
    }
    xor(low, high) {
        this.low ^= low;
        this.high ^= high;
        return this;
    }
    xorShift(bits) {
        if (bits >= 32) this.low ^= this.high >>> bits - 32;
        else {
            this.low ^= this.low >>> bits | this.high << 32 - bits;
            this.high ^= this.high >>> bits;
        }
        return this;
    }
}
const P1L = 0x85ebca87, P1H = 0x9e3779b1;
const P2L = 0x27d4eb4f, P2H = 0xc2b2ae3d;
const P3L = 0x9e3779f9, P3H = 0x165667b1;
const P4L = 0xc2b2ae63, P4H = 0x85ebca77;
const P5L = 0x165667c5, P5H = 0x27d4eb2f;
const read32 = (input, offset)=>input[offset] | input[offset + 1] << 8 | input[offset + 2] << 16 | input[offset + 3] << 24;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([
    1
]).buffer)[0] === 1;
// High word of an unsigned product by a constant. All intermediates stay below
// 2^53; Math.imul supplies the low word separately.
const multiplyHigh = (a, b)=>{
    const a0 = a & 65535, a1 = a >>> 16;
    const b0 = b & 65535, b1 = b >>> 16;
    return a1 * b1 + Math.floor(((a0 * b0 >>> 16) + a1 * b0 + a0 * b1) / 65536) | 0;
};
class XxHash64Hash extends IncrementalHash {
    v1 = new Uint64(P1L, P1H).add(P2L, P2H);
    v2 = new Uint64(P2L, P2H);
    v3 = new Uint64();
    v4 = new Uint64().add(~P1L, ~P1H).add(1, 0);
    lane = new Uint64();
    result = new Uint64();
    constructor(){
        super(32);
    }
    processBlock(input, offset) {
        this.processBlocks(input, offset, offset + 32);
    }
    processBlocks(input, offset, end) {
        const words = LITTLE_ENDIAN && (input.byteOffset & 3) === 0 && (offset & 3) === 0 ? new Int32Array(input.buffer, input.byteOffset, input.length >>> 2) : undefined;
        let a = this.v1.low | 0, ah = this.v1.high | 0;
        let b = this.v2.low | 0, bh = this.v2.high | 0;
        let c = this.v3.low | 0, ch = this.v3.high | 0;
        let d = this.v4.low | 0, dh = this.v4.high | 0;
        for(; offset < end; offset += 32){
            const index = offset >>> 2;
            let low = words ? words[index] : read32(input, offset), high = words ? words[index + 1] : read32(input, offset + 4);
            high = Math.imul(high, P2L) + Math.imul(low, P2H) + multiplyHigh(low, P2L) | 0;
            low = Math.imul(low, P2L);
            // Carry-out of a 32-bit sum, kept in integer arithmetic for the JIT.
            let sum = a + low | 0;
            high = ah + high + ((low & a | (low | a) & ~sum) >>> 31) | 0;
            low = sum | 0;
            let rotated = low << 31 | high >>> 1;
            high = high << 31 | low >>> 1;
            ah = Math.imul(high, P1L) + Math.imul(rotated, P1H) + multiplyHigh(rotated, P1L) | 0;
            a = Math.imul(rotated, P1L);
            low = words ? words[index + 2] : read32(input, offset + 8);
            high = words ? words[index + 3] : read32(input, offset + 12);
            high = Math.imul(high, P2L) + Math.imul(low, P2H) + multiplyHigh(low, P2L) | 0;
            low = Math.imul(low, P2L);
            sum = b + low | 0;
            high = bh + high + ((low & b | (low | b) & ~sum) >>> 31) | 0;
            low = sum | 0;
            rotated = low << 31 | high >>> 1;
            high = high << 31 | low >>> 1;
            bh = Math.imul(high, P1L) + Math.imul(rotated, P1H) + multiplyHigh(rotated, P1L) | 0;
            b = Math.imul(rotated, P1L);
            low = words ? words[index + 4] : read32(input, offset + 16);
            high = words ? words[index + 5] : read32(input, offset + 20);
            high = Math.imul(high, P2L) + Math.imul(low, P2H) + multiplyHigh(low, P2L) | 0;
            low = Math.imul(low, P2L);
            sum = c + low | 0;
            high = ch + high + ((low & c | (low | c) & ~sum) >>> 31) | 0;
            low = sum | 0;
            rotated = low << 31 | high >>> 1;
            high = high << 31 | low >>> 1;
            ch = Math.imul(high, P1L) + Math.imul(rotated, P1H) + multiplyHigh(rotated, P1L) | 0;
            c = Math.imul(rotated, P1L);
            low = words ? words[index + 6] : read32(input, offset + 24);
            high = words ? words[index + 7] : read32(input, offset + 28);
            high = Math.imul(high, P2L) + Math.imul(low, P2H) + multiplyHigh(low, P2L) | 0;
            low = Math.imul(low, P2L);
            sum = d + low | 0;
            high = dh + high + ((low & d | (low | d) & ~sum) >>> 31) | 0;
            low = sum | 0;
            rotated = low << 31 | high >>> 1;
            high = high << 31 | low >>> 1;
            dh = Math.imul(high, P1L) + Math.imul(rotated, P1H) + multiplyHigh(rotated, P1L) | 0;
            d = Math.imul(rotated, P1L);
        }
        this.v1.set(a, ah);
        this.v2.set(b, bh);
        this.v3.set(c, ch);
        this.v4.set(d, dh);
    }
    digest() {
        const hash = this.result;
        const lane = this.lane;
        if (this.length >= 32) {
            hash.set(this.v1.low, this.v1.high).rotate(1);
            lane.set(this.v2.low, this.v2.high).rotate(7);
            hash.add(lane.low, lane.high);
            lane.set(this.v3.low, this.v3.high).rotate(12);
            hash.add(lane.low, lane.high);
            lane.set(this.v4.low, this.v4.high).rotate(18);
            hash.add(lane.low, lane.high);
            this.merge(hash, this.v1);
            this.merge(hash, this.v2);
            this.merge(hash, this.v3);
            this.merge(hash, this.v4);
        } else hash.set(P5L, P5H);
        hash.add(this.length >>> 0, Math.floor(this.length / 0x100000000));
        let offset = 0;
        while(offset + 8 <= this.buffered){
            lane.set(this.buffer.readInt32LE(offset), this.buffer.readInt32LE(offset + 4)).multiply(P2L, P2H).rotate(31).multiply(P1L, P1H);
            hash.xor(lane.low, lane.high).rotate(27).multiply(P1L, P1H).add(P4L, P4H);
            offset += 8;
        }
        if (offset + 4 <= this.buffered) {
            lane.set(this.buffer.readInt32LE(offset), 0).multiply(P1L, P1H);
            hash.xor(lane.low, lane.high).rotate(23).multiply(P2L, P2H).add(P3L, P3H);
            offset += 4;
        }
        while(offset < this.buffered){
            lane.set(this.buffer[offset++], 0).multiply(P5L, P5H);
            hash.xor(lane.low, lane.high).rotate(11).multiply(P1L, P1H);
        }
        hash.xorShift(33).multiply(P2L, P2H).xorShift(29).multiply(P3L, P3H).xorShift(32);
        const result = Buffer.allocUnsafe(8);
        result.writeUInt32BE(hash.high >>> 0, 0);
        result.writeUInt32BE(hash.low >>> 0, 4);
        return result;
    }
    merge(hash, acc) {
        const lane = this.lane;
        lane.set(acc.low, acc.high).multiply(P2L, P2H).rotate(31).multiply(P1L, P1H);
        hash.xor(lane.low, lane.high).multiply(P1L, P1H).add(P4L, P4H);
    }
}
class DebugHash {
    string = '';
    update(data) {
        if (typeof data !== 'string') data = data.toString('utf8');
        const prefix = Buffer.from('@webpack-debug-digest@').toString('hex');
        if (data.startsWith(prefix)) {
            data = Buffer.from(data.slice(prefix.length), 'hex').toString();
        }
        this.string += `[${data}](${new Error().stack.split('\n', 3)[2]})\n`;
        return this;
    }
    digest() {
        return Buffer.from(`@webpack-debug-digest@${this.string}`).toString('hex');
    }
}
function createHash(algorithm = 'xxhash64') {
    if (typeof algorithm === 'function') return new BulkHash(()=>new algorithm());
    switch(algorithm){
        case 'md4':
            return new BatchedHash(new Md4Hash());
        case 'xxhash64':
            return new BatchedHash(new XxHash64Hash());
        case 'debug':
            return new DebugHash();
        default:
            return new BulkHash(()=>(0, __TURBOPACK__imported__module__$5b$externals$5d2f$crypto__$5b$external$5d$__$28$crypto$2c$__cjs$29$__["createHash"])(algorithm === 'native-md4' ? 'md4' : algorithm));
    }
}
}),"[turbopack-node]/transforms/webpack-loaders.ts [webpack_loaders] (ecmascript)",((__turbopack_context__) => {


__turbopack_context__.s([
    "default",
    ()=>transform
]);
var __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/path [external] (path, cjs)");
var __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$compiled$2f$stacktrace$2d$parser$2f$index$2e$js__$5b$webpack_loaders$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[turbopack-node]/compiled/stacktrace-parser/index.js [webpack_loaders] (ecmascript)");
var __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$error$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[turbopack-node]/error.ts [webpack_loaders] (ecmascript)");
var __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$transforms$2f$transforms$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[turbopack-node]/transforms/transforms.ts [webpack_loaders] (ecmascript)");
var __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$transforms$2f$webpack$2d$loaders$2d$runtime$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[turbopack-node]/transforms/webpack-loaders-runtime.ts [webpack_loaders] (ecmascript)");
var __TURBOPACK__imported__module__$5b$externals$5d2f$fs__$5b$external$5d$__$28$fs$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/fs [external] (fs, cjs)");
var __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$transforms$2f$webpack$2d$loaders$2d$utils$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[turbopack-node]/transforms/webpack-loaders-utils.ts [webpack_loaders] (ecmascript)");
var __TURBOPACK__imported__module__$5b$externals$5d2f$url__$5b$external$5d$__$28$url$2c$__cjs$29$__ = __turbopack_context__.i("[externals]/url [external] (url, cjs)");
;
;
;
;
;
;
;
;
;
const { runLoaders } = __turbopack_context__.r("[externals]/next/dist/compiled/loader-runner [external] (next/dist/compiled/loader-runner, cjs)");
const contextDir = process.cwd();
const LogType = Object.freeze({
    error: 'error',
    warn: 'warn',
    info: 'info',
    log: 'log',
    debug: 'debug',
    trace: 'trace',
    group: 'group',
    groupCollapsed: 'groupCollapsed',
    groupEnd: 'groupEnd',
    profile: 'profile',
    profileEnd: 'profileEnd',
    time: 'time',
    clear: 'clear',
    status: 'status'
});
const loaderFlag = 'LOADER_EXECUTION';
const cutOffByFlag = (stack, flag)=>{
    const errorStack = stack.split('\n');
    for(let i = 0; i < errorStack.length; i++){
        if (errorStack[i].includes(flag)) {
            errorStack.length = i;
        }
    }
    return errorStack.join('\n');
};
/**
 * @param stack stack trace
 * @returns stack trace without the loader execution flag included
 */ const cutOffLoaderExecution = (stack)=>cutOffByFlag(stack, loaderFlag);
class DummySpan {
    traceChild() {
        return new DummySpan();
    }
    traceFn(fn) {
        return fn(this);
    }
    async traceAsyncFn(fn) {
        return await fn(this);
    }
    stop() {
        return;
    }
}
const transform = (ipc, content, name, query, loaders, target, mode, sourceMap)=>{
    return new Promise((resolve, reject)=>{
        const resource = (0, __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["resolve"])(contextDir, name);
        const resourceDir = (0, __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["dirname"])(resource);
        const loadersWithOptions = loaders.map((loader)=>typeof loader === 'string' ? {
                loader,
                options: {}
            } : loader);
        const buildDependencies = new Set();
        const logs = [];
        runLoaders({
            resource: resource + query,
            context: {
                version: 2,
                _module: {
                    // For debugging purpose, if someone find context is not full compatible to
                    // webpack they can guess this comes from turbopack
                    __reserved: 'TurbopackContext'
                },
                currentTraceSpan: new DummySpan(),
                rootContext: contextDir,
                target,
                mode,
                sourceMap,
                utils: {
                    absolutify: __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$transforms$2f$webpack$2d$loaders$2d$utils$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__["absolutify"],
                    contextify: __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$transforms$2f$webpack$2d$loaders$2d$utils$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__["contextify"],
                    createHash: __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$transforms$2f$webpack$2d$loaders$2d$utils$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__["createHash"]
                },
                getOptions () {
                    const entry = this.loaders[this.loaderIndex];
                    return entry.options && typeof entry.options === 'object' ? entry.options : {};
                },
                addBuildDependency (dependency) {
                    buildDependencies.add(dependency);
                },
                fs: {
                    stat (p, optionsOrCallback, callback) {
                        const file = p instanceof URL ? (0, __TURBOPACK__imported__module__$5b$externals$5d2f$url__$5b$external$5d$__$28$url$2c$__cjs$29$__["fileURLToPath"])(p) : p.toString();
                        ipc.sendRequest({
                            type: 'trackFileStat',
                            file
                        }).then(()=>{
                            if (typeof optionsOrCallback === 'function') {
                                __TURBOPACK__imported__module__$5b$externals$5d2f$fs__$5b$external$5d$__$28$fs$2c$__cjs$29$__["default"].stat(p, optionsOrCallback);
                            } else {
                                __TURBOPACK__imported__module__$5b$externals$5d2f$fs__$5b$external$5d$__$28$fs$2c$__cjs$29$__["default"].stat(p, optionsOrCallback, callback);
                            }
                        }, (err)=>ipc.sendError(err));
                    },
                    readFile (p, optionsOrCb, maybeCb) {
                        ipc.sendRequest({
                            type: 'trackFileRead',
                            file: p
                        }).then(()=>{
                            __TURBOPACK__imported__module__$5b$externals$5d2f$fs__$5b$external$5d$__$28$fs$2c$__cjs$29$__["default"].readFile(p, optionsOrCb, maybeCb);
                        }, (err)=>{
                            ipc.sendError(err);
                        // sendError is going to stop the process, no need to call callback
                        });
                    }
                },
                resolve (lookupPath, request, callback) {
                    return this.getResolve()(lookupPath, request, callback);
                },
                getResolve: (options = {})=>{
                    const rustOptions = {
                        aliasFields: undefined,
                        conditionNames: undefined,
                        noPackageJson: false,
                        extensions: undefined,
                        mainFields: undefined,
                        noExportsField: false,
                        mainFiles: undefined,
                        noModules: false,
                        preferRelative: false
                    };
                    if (options.alias) {
                        if (!Array.isArray(options.alias) || options.alias.length > 0) {
                            throw new Error('alias resolve option is not supported');
                        }
                    }
                    if (options.aliasFields) {
                        if (!Array.isArray(options.aliasFields)) {
                            throw new Error('aliasFields resolve option must be an array');
                        }
                        rustOptions.aliasFields = options.aliasFields;
                    }
                    if (options.conditionNames) {
                        if (!Array.isArray(options.conditionNames)) {
                            throw new Error('conditionNames resolve option must be an array');
                        }
                        rustOptions.conditionNames = options.conditionNames;
                    }
                    if (options.descriptionFiles) {
                        if (!Array.isArray(options.descriptionFiles) || options.descriptionFiles.length > 0) {
                            throw new Error('descriptionFiles resolve option is not supported');
                        }
                        rustOptions.noPackageJson = true;
                    }
                    if (options.extensions) {
                        if (!Array.isArray(options.extensions)) {
                            throw new Error('extensions resolve option must be an array');
                        }
                        rustOptions.extensions = options.extensions;
                    }
                    if (options.mainFields) {
                        if (!Array.isArray(options.mainFields)) {
                            throw new Error('mainFields resolve option must be an array');
                        }
                        rustOptions.mainFields = options.mainFields;
                    }
                    if (options.exportsFields) {
                        if (!Array.isArray(options.exportsFields) || options.exportsFields.length > 0) {
                            throw new Error('exportsFields resolve option is not supported');
                        }
                        rustOptions.noExportsField = true;
                    }
                    if (options.mainFiles) {
                        if (!Array.isArray(options.mainFiles)) {
                            throw new Error('mainFiles resolve option must be an array');
                        }
                        rustOptions.mainFiles = options.mainFiles;
                    }
                    if (options.modules) {
                        if (!Array.isArray(options.modules) || options.modules.length > 0) {
                            throw new Error('modules resolve option is not supported');
                        }
                        rustOptions.noModules = true;
                    }
                    if (options.restrictions) {
                    // TODO This is ignored for now
                    }
                    if (options.dependencyType) {
                    // TODO This is ignored for now
                    }
                    if (options.preferRelative) {
                        if (typeof options.preferRelative !== 'boolean') {
                            throw new Error('preferRelative resolve option must be a boolean');
                        }
                        rustOptions.preferRelative = options.preferRelative;
                    }
                    return (lookupPath, request, callback)=>{
                        if (__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].isAbsolute(request)) {
                            // Relativize absolute requests. Turbopack disallow them in JS code, but here it's
                            // generated programatically and there is a smaller problem of
                            // non-cacheable/non-portable builds.
                            request = __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].relative(lookupPath, request);
                            // On Windows, the path might be still absolute if it's on a different drive. Just
                            // let the resolver throw the error in that case.
                            if (!__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].isAbsolute(request) && request.split(__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].sep)[0] !== '..') {
                                request = './' + request;
                            }
                        }
                        const promise = ipc.sendRequest({
                            type: 'resolve',
                            options: rustOptions,
                            lookupPath,
                            request
                        }).then((unknownResult)=>{
                            let result = unknownResult;
                            if (result && typeof result.path === 'string') {
                                return result.path;
                            } else {
                                throw Error('Expected { path: string } from resolve request');
                            }
                        });
                        if (callback) {
                            promise.then((result)=>callback(undefined, result), (err)=>callback(err)).catch((err)=>{
                                ipc.sendError(err);
                            });
                        } else {
                            return promise;
                        }
                    };
                },
                emitWarning: makeErrorEmitter('warning', ipc),
                emitError: makeErrorEmitter('error', ipc),
                importModule (request, optionsOrCallback, maybeCallback) {
                    // Support both (request, options, callback) and (request, options) -> Promise
                    let callback;
                    if (typeof optionsOrCallback === 'function') {
                        callback = optionsOrCallback;
                    } else {
                        callback = maybeCallback;
                    }
                    const doImport = async ()=>{
                        let actualRequest = request;
                        // The webpack API allows absolute paths in importModule requests,
                        // but Turbopack's resolver expects relative paths. Convert absolute
                        // paths to relative ones for backward compatibility with webpack loaders.
                        if (__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].isAbsolute(request)) {
                            actualRequest = __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].relative(resourceDir, request);
                            if (!__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].isAbsolute(actualRequest) && actualRequest.split(__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].sep)[0] !== '..') {
                                actualRequest = './' + actualRequest;
                            }
                        }
                        const result = await ipc.sendRequest({
                            type: 'importModule',
                            lookupPath: resourceDir,
                            request: actualRequest
                        });
                        return (0, __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$transforms$2f$webpack$2d$loaders$2d$runtime$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__["evaluateBundle"])(result);
                    };
                    if (!callback) {
                        return doImport();
                    }
                    doImport().then((result)=>callback(null, result), (err)=>callback(err));
                },
                getLogger (name) {
                    const logFn = (logType, ...args)=>{
                        let trace;
                        switch(logType){
                            case LogType.warn:
                            case LogType.error:
                            case LogType.trace:
                            case LogType.debug:
                                trace = (0, __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$compiled$2f$stacktrace$2d$parser$2f$index$2e$js__$5b$webpack_loaders$5d$__$28$ecmascript$29$__["parse"])(cutOffLoaderExecution(new Error('Trace').stack).split('\n').slice(3).join('\n'));
                                break;
                            default:
                                break;
                        }
                        // Batch logs messages to be sent at the end
                        logs.push({
                            time: Date.now(),
                            logType,
                            args,
                            trace
                        });
                    };
                    let timers;
                    let timersAggregates;
                    // See https://github.com/webpack/webpack/blob/a48c34b34d2d6c44f9b2b221d7baf278d34ac0be/lib/logging/Logger.js#L8
                    return {
                        error: logFn.bind(this, LogType.error),
                        warn: logFn.bind(this, LogType.warn),
                        info: logFn.bind(this, LogType.info),
                        log: logFn.bind(this, LogType.log),
                        debug: logFn.bind(this, LogType.debug),
                        assert: (assertion, ...args)=>{
                            if (!assertion) {
                                logFn(LogType.error, ...args);
                            }
                        },
                        trace: logFn.bind(this, LogType.trace),
                        clear: logFn.bind(this, LogType.clear),
                        status: logFn.bind(this, LogType.status),
                        group: logFn.bind(this, LogType.group),
                        groupCollapsed: logFn.bind(this, LogType.groupCollapsed),
                        groupEnd: logFn.bind(this, LogType.groupEnd),
                        profile: logFn.bind(this, LogType.profile),
                        profileEnd: logFn.bind(this, LogType.profileEnd),
                        time: (label)=>{
                            timers = timers || new Map();
                            timers.set(label, process.hrtime());
                        },
                        timeLog: (label)=>{
                            const prev = timers && timers.get(label);
                            if (!prev) {
                                throw new Error(`No such label '${label}' for WebpackLogger.timeLog()`);
                            }
                            const time = process.hrtime(prev);
                            logFn(LogType.time, [
                                label,
                                ...time
                            ]);
                        },
                        timeEnd: (label)=>{
                            const prev = timers && timers.get(label);
                            if (!prev) {
                                throw new Error(`No such label '${label}' for WebpackLogger.timeEnd()`);
                            }
                            const time = process.hrtime(prev);
                            /** @type {Map<string | undefined, [number, number]>} */ timers.delete(label);
                            logFn(LogType.time, [
                                label,
                                ...time
                            ]);
                        },
                        timeAggregate: (label)=>{
                            const prev = timers && timers.get(label);
                            if (!prev) {
                                throw new Error(`No such label '${label}' for WebpackLogger.timeAggregate()`);
                            }
                            const time = process.hrtime(prev);
                            /** @type {Map<string | undefined, [number, number]>} */ timers.delete(label);
                            /** @type {Map<string | undefined, [number, number]>} */ timersAggregates = timersAggregates || new Map();
                            const current = timersAggregates.get(label);
                            if (current !== undefined) {
                                if (time[1] + current[1] > 1e9) {
                                    time[0] += current[0] + 1;
                                    time[1] = time[1] - 1e9 + current[1];
                                } else {
                                    time[0] += current[0];
                                    time[1] += current[1];
                                }
                            }
                            timersAggregates.set(label, time);
                        },
                        timeAggregateEnd: (label)=>{
                            if (timersAggregates === undefined) return;
                            const time = timersAggregates.get(label);
                            if (time === undefined) return;
                            timersAggregates.delete(label);
                            logFn(LogType.time, [
                                label,
                                ...time
                            ]);
                        }
                    };
                }
            },
            loaders: loadersWithOptions.map((loader)=>({
                    loader: /*TURBOPACK member replacement*/ __turbopack_context__.x.resolve(loader.loader, {
                        paths: [
                            contextDir,
                            resourceDir
                        ]
                    }),
                    options: loader.options
                })),
            readResource: (_filename, callback)=>{
                // TODO assuming that filename === resource, but loaders might change that
                let data = typeof content === 'string' ? Buffer.from(content, 'utf-8') : Buffer.from(content.binary, 'base64');
                callback(null, data);
            }
        }, (err, result)=>{
            if (logs.length) {
                ipc.sendInfo({
                    type: 'log',
                    logs: logs
                });
                logs.length = 0;
            }
            ipc.sendInfo({
                type: 'dependencies',
                envVariables: (0, __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$transforms$2f$transforms$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__["getReadEnvVariables"])(),
                filePaths: [
                    ...result.fileDependencies,
                    ...result.missingDependencies
                ],
                directories: result.contextDependencies.map((dep)=>[
                        dep,
                        '**'
                    ]),
                buildDependencyRequests: [
                    ...buildDependencies
                ].map((dependency)=>{
                    // Webpack uses a trailing slash or backslash to identify directory build dependencies:
                    // https://github.com/webpack/webpack/blob/v5.98.0/lib/FileSystemInfo.js#L1741-L1748
                    const isDirectory = /[\\/]$/.test(dependency);
                    let request = isDirectory ? dependency.slice(0, -1) : dependency;
                    if (__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].isAbsolute(request)) {
                        request = __TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].relative(contextDir, request);
                        if (!__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].isAbsolute(request) && request.split(__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].sep)[0] !== '..') {
                            request = `./${request}`;
                        }
                    }
                    request = ("TURBOPACK compile-time falsy", 0) ? "TURBOPACK unreachable" : request.replaceAll(__TURBOPACK__imported__module__$5b$externals$5d2f$path__$5b$external$5d$__$28$path$2c$__cjs$29$__["default"].sep, '/');
                    return [
                        request,
                        isDirectory
                    ];
                }).sort(([a], [b])=>a.localeCompare(b))
            });
            if (err) {
                // Resolve loader paths to include in the error message using
                // the same "(from ...)" style as webpack's format-webpack-messages.
                const loaderPathList = loadersWithOptions.map((l)=>{
                    try {
                        return /*TURBOPACK member replacement*/ __turbopack_context__.x.resolve(l.loader, {
                            paths: [
                                contextDir,
                                resourceDir
                            ]
                        });
                    } catch  {
                        return l.loader;
                    }
                });
                const loaderPaths = loaderPathList.join(', ');
                if (!(err instanceof Error)) {
                    // String throws lose their stack trace, so we create a
                    // synthetic one pointing at the loader.
                    const wrappedErr = new Error(`${String(err)}\n  (from ${loaderPaths})`);
                    wrappedErr.stack = `Error: ${String(err)}\n    at loader (${loaderPaths})`;
                    return reject(wrappedErr);
                }
                // Only append "(from ...)" when no loader path is already
                // visible in the stack trace, to avoid redundant noise.
                const stack = typeof err.stack === 'string' ? err.stack : '';
                if (!loaderPathList.some((p)=>stack.includes(p))) {
                    err.message += `\n  (from ${loaderPaths})`;
                }
                return reject(err);
            }
            if (!result.result) return reject(new Error('No result from loaders'));
            const [source, map] = result.result;
            const resolvedValue = {
                source: Buffer.isBuffer(source) ? {
                    binary: source.toString('base64')
                } : source,
                map: typeof map === 'string' ? map : typeof map === 'object' ? JSON.stringify(map) : undefined
            };
            // Delay resolution by one event loop turn to catch deferred errors
            // from loaders (e.g. unhandled Promise rejections, setTimeout throws).
            // During this delay, uncaughtException/unhandledRejection handlers can
            // fire and send the error via IPC before we send the 'end' message.
            setTimeout(()=>resolve(resolvedValue), 0);
        });
    });
};
;
function makeErrorEmitter(severity, ipc) {
    return function(error) {
        ipc.sendInfo({
            type: 'emittedError',
            severity: severity,
            error: (0, __TURBOPACK__imported__module__$5b$turbopack$2d$node$5d2f$error$2e$ts__$5b$webpack_loaders$5d$__$28$ecmascript$29$__["structuredError"])(error)
        });
    };
}
})]})(),"[externals]/crypto [external] (crypto, cjs)",((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("crypto", () => require("crypto"));

module.exports = mod;
}),"[externals]/fs [external] (fs, cjs)",((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("fs", () => require("fs"));

module.exports = mod;
}),"[externals]/module [external] (module, cjs)",((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("module", () => require("module"));

module.exports = mod;
}),"[externals]/next/dist/compiled/loader-runner [external] (next/dist/compiled/loader-runner, cjs)",((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("next/dist/compiled/loader-runner", () => require("next/dist/compiled/loader-runner"));

module.exports = mod;
}),"[externals]/path [external] (path, cjs)",((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("path", () => require("path"));

module.exports = mod;
}),"[externals]/stream [external] (stream, cjs)",((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("stream", () => require("stream"));

module.exports = mod;
}),"[externals]/url [external] (url, cjs)",((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("url", () => require("url"));

module.exports = mod;
}),"[externals]/vm [external] (vm, cjs)",((__turbopack_context__, module, exports) => {

var mod = __turbopack_context__.x("vm", () => require("vm"));

module.exports = mod;
})];

//# sourceMappingURL=%5Broot-of-the-server%5D__1pfweuu_ulh7f._.js.map