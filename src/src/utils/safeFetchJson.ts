export class PreviewAuthRedirectError extends Error {
  constructor(message = 'Preview authorization is required. Open the preview in a new tab and try again.') {
    super(message);
    this.name = 'PreviewAuthRedirectError';
  }
}

export function isPreviewAuthRedirectResponse(response: Response): boolean {
  return (
    response.status === 401 &&
    response.headers.get('content-type')?.includes('text/html') === true
  );
}

export async function parseJsonSafely<T>(
  response: Response
): Promise<{
  data: T | null;
  errorMessage: string | null;
  isPreviewAuthRedirect: boolean;
}> {
  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('text/html')) {
    return {
      data: null,
      errorMessage: 'The server returned an HTML page instead of JSON.',
      isPreviewAuthRedirect: response.status === 401,
    };
  }

  try {
    const data = (await response.json()) as T;
    return {
      data,
      errorMessage: null,
      isPreviewAuthRedirect: false,
    };
  } catch {
    return {
      data: null,
      errorMessage: `The server returned an invalid response (${response.status}).`,
      isPreviewAuthRedirect: false,
    };
  }
}
