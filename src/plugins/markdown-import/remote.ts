import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import ipaddr from "ipaddr.js";
import { imageExtensions, maxImageBytes } from "./limits.ts";

export function publicAddress(address: string): boolean {
	const ip = ipaddr.process(address);
	// Only global IPv6 unicast. This also excludes locally configured IPv4
	// translation prefixes outside the global unicast allocation.
	return ip.range() === "unicast" && ip.toString() !== "168.63.129.16" &&
		(ip.kind() === "ipv4" || (ip as ipaddr.IPv6).match(ipaddr.IPv6.parse("2000::"), 3));
}

function targetUrl(source: string, base?: URL): URL {
	let url: URL;
	try { url = new URL(source, base); }
	catch { throw new Error("INVALID_URL"); }
	if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) {
		throw new Error("BLOCKED_TARGET");
	}
	if (base?.protocol === "https:" && url.protocol !== "https:") throw new Error("BLOCKED_TARGET");
	return url;
}

async function requestPublic(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
	const host = url.hostname.replace(/^\[|\]$/g, "");
	const addresses = ipaddr.isValid(host)
		? [{ address: host, family: host.includes(":") ? 6 : 4 }]
		: await lookup(host, { all: true });
	if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
		throw new Error("BLOCKED_TARGET");
	}
	signal.throwIfAborted();
	const connect = url.protocol === "https:" ? httpsRequest : httpRequest;
	const { address, family } = addresses[0];
	// Pin the socket to the checked address, retaining the hostname for TLS and Host.
	return new Promise((resolve, reject) => {
		const req = connect(url, {
			signal,
			agent: false,
			family,
			lookup: (_hostname, _options, callback) => callback(null, address, family),
			headers: { Accept: "image/*", "Accept-Encoding": "identity" },
		}, resolve);
		req.on("error", reject);
		req.end();
	});
}

export async function downloadImage(source: string) {
	const signal = AbortSignal.timeout(8000);
	const download = async () => {
		let url = targetUrl(source);
		for (let redirects = 0; ; redirects++) {
			const response = await requestPublic(url, signal);
			if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
				response.destroy();
				if (redirects === 3 || !response.headers.location) throw new Error("REDIRECT_LIMIT");
				url = targetUrl(response.headers.location, url);
				continue;
			}

			try {
				if (response.statusCode !== 200) throw new Error(`HTTP ${response.statusCode}`);
				const mime = response.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() ?? "";
				if (!Object.hasOwn(imageExtensions, mime) ||
					(response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity")) {
					throw new Error("UNSUPPORTED_IMAGE");
				}
				if (Number(response.headers["content-length"]) > maxImageBytes) throw new Error("IMAGE_TOO_LARGE");
				const chunks: Buffer[] = [];
				let size = 0;
				for await (const chunk of response as AsyncIterable<Buffer>) {
					size += chunk.length;
					if (size > maxImageBytes) throw new Error("IMAGE_TOO_LARGE");
					chunks.push(chunk);
				}
				if (!size) throw new Error("UNSUPPORTED_IMAGE");
				return { mime, bytes: Buffer.concat(chunks, size) };
			} finally {
				response.destroy();
			}
		}
	};

	// DNS may outlast socket cancellation. Bound the caller's wait as well.
	let onAbort: () => void;
	try {
		return await Promise.race([download(), new Promise<never>((_, reject) => {
			onAbort = () => reject(new Error("IMAGE_TIMEOUT"));
			signal.addEventListener("abort", onAbort, { once: true });
		})]);
	} catch (error) {
		if (signal.aborted) throw new Error("IMAGE_TIMEOUT");
		if (error instanceof Error && /^(?:[A-Z_]+|HTTP \d{3})$/.test(error.message)) throw error;
		throw new Error("DOWNLOAD_FAILED");
	} finally {
		signal.removeEventListener("abort", onAbort!);
	}
}
