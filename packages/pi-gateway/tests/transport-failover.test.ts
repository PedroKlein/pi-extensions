import { convertMessages as convertGoogleMessages } from "@earendil-works/pi-ai/api/google-shared";
import { describe, expect, it, vi } from "vitest";

import { createGatewayTransport, type UnknownModel } from "../src/transport-core.js";

interface TestMessage {
	role: "assistant";
	content: unknown[];
	provider: string;
	model: string;
	stopReason: "stop" | "error";
	errorStatus?: number;
	errorMessage?: string;
}

function source(events: unknown[]) {
	return {
		async *[Symbol.asyncIterator]() {
			for (const event of events) yield event;
		},
	};
}

function message(provider: string, stopReason: "stop" | "error"): TestMessage {
	return {
		role: "assistant",
		content: [],
		provider,
		model: "real-model",
		stopReason,
		...(stopReason === "error"
			? { errorStatus: 503, errorMessage: "service unavailable" }
			: {}),
	};
}

function target(backendName: string) {
	return {
		backendName,
		realApi: "test-api",
		realModelId: "real-model",
		realBaseUrl: "https://example.invalid",
		realModel: { id: "real-model", api: "test-api", provider: backendName },
		realAuth: { auth: { apiKey: `${backendName}-key` } },
	};
}

async function collect(stream: unknown): Promise<any[]> {
	const events: any[] = [];
	for await (const event of stream as AsyncIterable<any>) events.push(event);
	return events;
}

describe("gateway transport failover", () => {
	it("suppresses a pre-output transient failure, retries, and preserves alias identity", async () => {
		const deliver = vi.fn((_kind: unknown, model: UnknownModel) => {
			const provider = String(model.provider);
			const output = message(provider, provider === "backend-a" ? "error" : "stop");
			return provider === "backend-a"
				? source([{ type: "start", partial: output }, { type: "error", reason: "error", error: output }])
				: source([
						{ type: "start", partial: output },
						{ type: "text_delta", contentIndex: 0, delta: "ok", partial: output },
						{ type: "done", reason: "stop", message: output },
					]);
		});
		const transport = createGatewayTransport({ registerApi: vi.fn(), deliver });
		transport.setRoutes({ "heavy-1": target("backend-a") });
		const onFailure = vi.fn(async () => {
			transport.setRoutes({ "heavy-1": target("backend-b") });
			return true;
		});
		transport.setFailureHandler(onFailure);
		const reportUsage = vi.fn();
		transport.setUsageReporter(reportUsage);

		const stream = transport.streamSimple({ id: "heavy-1", provider: "gateway", api: "gateway" }, {}, {});
		const events = await collect(stream);

		expect(deliver).toHaveBeenCalledTimes(2);
		expect(deliver.mock.calls[0][1]).toMatchObject({ id: "real-model", provider: "backend-a" });
		expect(deliver.mock.calls[1][1]).toMatchObject({ id: "real-model", provider: "backend-b" });
		expect(deliver.mock.calls[0][3]).toMatchObject({ apiKey: "backend-a-key" });
		expect(deliver.mock.calls[1][3]).toMatchObject({ apiKey: "backend-b-key" });
		expect(onFailure).toHaveBeenCalledWith(
			expect.objectContaining({
				aliasId: "heavy-1",
				backendName: "backend-a",
				errorStatus: 503,
			}),
		);
		expect(events.map((event) => event.type)).toEqual(["start", "text_delta", "done"]);
		expect(events.at(-1).message).toMatchObject({
			api: "gateway",
			provider: "gateway",
			model: "heavy-1",
			gatewayOrigin: {
				api: "test-api",
				provider: "backend-b",
				model: "real-model",
			},
		});
		expect(reportUsage).toHaveBeenCalledWith(
			expect.objectContaining({
				source: "pi-gateway",
				operation: "retry-start",
				model: "gateway/heavy-1",
				status: "start",
				retryLayer: "gateway",
				attempt: 1,
				route: "backend-a->backend-b",
			}),
		);
		expect(reportUsage).toHaveBeenCalledWith(
			expect.objectContaining({
				source: "pi-gateway",
				operation: "retry-complete",
				status: "complete",
				retryLayer: "gateway",
				attempt: 1,
				route: "backend-a->backend-b",
			}),
		);
	});

	it("does not replay after semantic output has already streamed", async () => {
		const output = message("backend-a", "error");
		const deliver = vi.fn(() =>
			source([
				{ type: "start", partial: output },
				{ type: "text_delta", contentIndex: 0, delta: "partial", partial: output },
				{ type: "error", reason: "error", error: output },
			]),
		);
		const transport = createGatewayTransport({ registerApi: vi.fn(), deliver });
		transport.setRoutes({ "heavy-1": target("backend-a") });
		const onFailure = vi.fn(async () => true);
		transport.setFailureHandler(onFailure);

		const events = await collect(transport.streamSimple({ id: "heavy-1" }, {}, {}));

		expect(deliver).toHaveBeenCalledTimes(1);
		expect(onFailure).not.toHaveBeenCalled();
		expect(events.map((event) => event.type)).toEqual(["start", "text_delta", "error"]);
	});

	it("preserves thought signatures across multi-turn same-backend replay without leaking origin", async () => {
		const signature = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=";
		const realModel = {
			id: "gemini-3.5-example",
			api: "google-generative-ai",
			provider: "backend-a",
			input: ["text"],
		};
		let capturedContext: any;
		let callCount = 0;

		const deliver = vi.fn((_kind: unknown, model: UnknownModel, context: unknown) => {
			callCount++;
			if (callCount === 1) {
				const turn1 = {
					role: "assistant",
					api: model.api,
					provider: model.provider,
					model: model.id,
					content: [
						{ type: "thinking", thinking: "plan", thinkingSignature: signature },
						{
							type: "toolCall",
							id: "call_1",
							name: "bash",
							arguments: { command: "ls" },
							thoughtSignature: signature,
						},
					],
					stopReason: "toolUse",
					timestamp: 1,
				};
				return source([
					{ type: "start", partial: turn1 },
					{ type: "done", reason: "toolUse", message: turn1 },
				]);
			}

			capturedContext = context;
			const turn2 = {
				role: "assistant",
				api: model.api,
				provider: model.provider,
				model: model.id,
				content: [{ type: "text", text: "done" }],
				stopReason: "stop",
				timestamp: 3,
			};
			return source([
				{ type: "start", partial: turn2 },
				{ type: "done", reason: "stop", message: turn2 },
			]);
		});

		const transport = createGatewayTransport({ deliver });
		transport.setRoutes({
			"heavy-1": {
				backendName: "backend-a",
				realApi: "google-generative-ai",
				realModelId: realModel.id,
				realBaseUrl: "https://backend-a.example",
				realModel,
			},
		});

		const turn1Events = await collect(
			transport.streamSimple(
				{ id: "heavy-1", provider: "gateway", api: "gateway" },
				{ messages: [{ role: "user", content: "run ls", timestamp: 0 }] },
				{},
			),
		);
		const projectedTurn1 = turn1Events.at(-1).message;
		expect(projectedTurn1).toMatchObject({
			api: "gateway",
			provider: "gateway",
			model: "heavy-1",
		});

		const callerContext = {
			messages: [
				{ role: "user", content: "run ls", timestamp: 0 },
				projectedTurn1,
				{
					role: "toolResult",
					toolCallId: "call_1",
					toolName: "bash",
					content: [{ type: "text", text: "ok" }],
					isError: false,
					timestamp: 2,
				},
			],
		};

		await collect(
			transport.streamSimple({ id: "heavy-1", provider: "gateway", api: "gateway" }, callerContext, {}),
		);

		expect(capturedContext.messages[1]).toMatchObject({
			api: "google-generative-ai",
			provider: "backend-a",
			model: "gemini-3.5-example",
		});
		expect(capturedContext.messages[1]).not.toHaveProperty("gatewayOrigin");
		expect(callerContext.messages[1]).toMatchObject({
			api: "gateway",
			provider: "gateway",
			model: "heavy-1",
		});

		const wireContents = convertGoogleMessages(realModel as never, capturedContext as never);
		const modelTurn = wireContents.find((entry) => entry.role === "model");
		const functionCallPart = modelTurn?.parts?.find((part) => "functionCall" in part);
		expect(functionCallPart).toMatchObject({
			functionCall: { name: "bash", id: "call_1" },
			thoughtSignature: signature,
		});
	});

	it("keeps originating backend identity distinct after failover so foreign signatures are stripped", async () => {
		const signature = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=";
		const modelA = {
			id: "gemini-3.5-example",
			api: "google-generative-ai",
			provider: "backend-a",
			input: ["text"],
		};
		const modelB = {
			id: "gemini-3.5-example",
			api: "google-generative-ai",
			provider: "backend-b",
			input: ["text"],
		};
		let capturedModelBContext: any;

		const deliver = vi.fn((_kind: unknown, model: UnknownModel, context: unknown) => {
			if (model.provider === "backend-a") {
				const turn1 = {
					role: "assistant",
					api: model.api,
					provider: model.provider,
					model: model.id,
					content: [
						{
							type: "toolCall",
							id: "call_1",
							name: "bash",
							arguments: { command: "ls" },
							thoughtSignature: signature,
						},
					],
					stopReason: "toolUse",
					timestamp: 1,
				};
				return source([
					{ type: "start", partial: turn1 },
					{ type: "done", reason: "toolUse", message: turn1 },
				]);
			}
			capturedModelBContext = context;
			const turn2 = {
				role: "assistant",
				api: model.api,
				provider: model.provider,
				model: model.id,
				content: [{ type: "text", text: "ok" }],
				stopReason: "stop",
				timestamp: 3,
			};
			return source([
				{ type: "start", partial: turn2 },
				{ type: "done", reason: "stop", message: turn2 },
			]);
		});

		const transport = createGatewayTransport({ deliver });
		transport.setRoutes({
			"heavy-1": {
				backendName: "backend-a",
				realApi: "google-generative-ai",
				realModelId: modelA.id,
				realBaseUrl: "https://backend-a.example",
				realModel: modelA,
			},
		});

		const turn1Events = await collect(
			transport.streamSimple(
				{ id: "heavy-1", provider: "gateway", api: "gateway" },
				{ messages: [{ role: "user", content: "run ls", timestamp: 0 }] },
				{},
			),
		);
		const projectedTurn1 = turn1Events.at(-1).message;

		transport.setRoutes({
			"heavy-1": {
				backendName: "backend-b",
				realApi: "google-generative-ai",
				realModelId: modelB.id,
				realBaseUrl: "https://backend-b.example",
				realModel: modelB,
			},
		});

		await collect(
			transport.streamSimple(
				{ id: "heavy-1", provider: "gateway", api: "gateway" },
				{
					messages: [
						{ role: "user", content: "run ls", timestamp: 0 },
						projectedTurn1,
						{
							role: "toolResult",
							toolCallId: "call_1",
							toolName: "bash",
							content: [{ type: "text", text: "ok" }],
							isError: false,
							timestamp: 2,
						},
					],
				},
				{},
			),
		);

		expect(capturedModelBContext.messages[1]).toMatchObject({
			api: "google-generative-ai",
			provider: "backend-a",
			model: "gemini-3.5-example",
		});

		const wireContents = convertGoogleMessages(modelB as never, capturedModelBContext as never);
		const modelTurn = wireContents.find((entry) => entry.role === "model");
		const functionCallPart = modelTurn?.parts?.find((part) => "functionCall" in part);
		expect(functionCallPart).not.toHaveProperty("thoughtSignature");
	});
});
