import { z } from 'zod';
import type { InputImage, PreparedRequest, ProviderAdapter } from '../contracts.ts';
import type { Config } from '../config.ts';
import { Http, jsonBody } from '../http.ts';
import { ImageError } from '../errors.ts';
import { numericUsage } from './usage.ts';

const responseSchema = z.object({
  id: z.string().optional(), status: z.string().optional(),
  steps: z.array(z.object({
    type: z.string(), content: z.array(z.object({ type: z.string(), data: z.string().optional() })).optional(),
  })),
  usage: z.record(z.string(), z.unknown()).optional(),
});

const base = 'https://generativelanguage.googleapis.com';
// Nano Banana 3's transparency and hard masks are documented on v1beta with this API revision only
// (aistudio.google.com/docs/image-generation, checked 2026-12-11). Older models stay on the live-tested v1 route.
const betaModels = new Set(['gemini-nano-banana-3']);
const apiRevision = '2026-05-20';

const image = (item: InputImage, referenceType?: 'base_image' | 'mask') => ({
  type: 'image', mime_type: item.mime, data: item.bytes.toString('base64'),
  ...(referenceType ? { annotations: [{ type: 'image_metadata', reference_type: referenceType }] } : {}),
});

function betaInput({ request, references, mask }: PreparedRequest) {
  const text = { type: 'text', text: request.prompt };
  if (!mask) return [text, ...references.map(item => image(item))];
  const [first, ...rest] = references;
  return [image(first!, 'base_image'), image(mask, 'mask'), ...rest.map(item => image(item)), text];
}

function body(input: PreparedRequest) {
  const { request, references } = input;
  const { options } = request;
  const beta = betaModels.has(request.model);
  return {
    model: beta ? request.model : `models/${request.model}`, store: false,
    input: beta ? betaInput(input) : [{ type: 'user_input', content: [
      { type: 'text', text: request.prompt }, ...references.map(item => image(item)),
    ] }],
    response_format: { type: 'image', aspect_ratio: options.aspect_ratio, image_size: options.resolution,
      ...(options.output_format ? { mime_type: `image/${options.output_format}` } : {}),
      ...(options.background ? { background: options.background } : {}) },
    ...(options.thinking_level ? { generation_config: { thinking_level: options.thinking_level } } : {}),
  };
}

export function geminiAdapter(config: Config, http: Http): ProviderAdapter {
  return {
    async submit(input, context) {
      const beta = betaModels.has(input.request.model);
      const raw = await http.json(`${base}/${beta ? 'v1beta' : 'v1'}/interactions`, {
        ...jsonBody(body(input)),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.key('gemini'),
          ...(beta ? { 'Api-Revision': apiRevision } : {}) },
        signal: context.signal,
      }, true);
      const parsed = responseSchema.safeParse(raw);
      if (!parsed.success) throw new ImageError('INVALID_RESPONSE', 'Gemini returned an unrecognized interaction response.');
      const images = parsed.data.steps.filter(step => step.type === 'model_output')
        .flatMap(step => step.content ?? [])
        .filter(part => part.type === 'image' && part.data)
        .map(part => ({ base64: part.data! }));
      if (!images.length) throw new ImageError('NO_IMAGE', 'Gemini completed without a final output image. Check the prompt and model access.');
      return { images, request_id: parsed.data.id, usage: numericUsage(parsed.data.usage) };
    },
  };
}
