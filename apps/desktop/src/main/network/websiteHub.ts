import { HttpTransportType, type IHttpConnectionOptions } from '@microsoft/signalr';
import { WebsiteSocket } from './websiteSocket';

/**
 * How the app reaches a hub on the website (notifications, remote): over a WebSocket, or by
 * long polling where a WebSocket does not get through. Never by Server-Sent Events.
 *
 * When a stream was held up on the way, its headers only arrived together with the server's
 * "Handshake was canceled." 15 seconds later. In Node the SignalR client then handles that
 * message before it has marked the connection open, its clean-up throws "stopConnection ...
 * was called while the connection is still in the connecting state" from inside the stream's
 * event handler, and the main process went down with an error dialog. Long polling has no such
 * gap: each poll is a whole response that comes after the connection is open.
 */
export const WEBSITE_HUB_TRANSPORTS = HttpTransportType.WebSockets | HttpTransportType.LongPolling;

// SignalR reads `WebSocket` from these options but leaves it out of the public type.
export function websiteHubOptions(
  accessToken: () => Promise<string>,
): IHttpConnectionOptions & { WebSocket: unknown } {
  return {
    accessTokenFactory: accessToken,
    transport: WEBSITE_HUB_TRANSPORTS,
    WebSocket: WebsiteSocket,
    // Notifications and remote signaling (which carries addresses) never go to a log.
    logMessageContent: false,
  };
}
