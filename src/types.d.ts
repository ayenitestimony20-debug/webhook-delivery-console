export {};

declare global {
  namespace Express {
    interface Request {
      apiKey?: {
        id: string;
        workspaceId: string;
        permissions: string[];
      };
    }
  }
}
