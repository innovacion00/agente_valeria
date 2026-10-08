import { cancelBookingTool, createBookingTool, escalateTool, replyTool } from './action-tools';
import type { Tool } from './define';
import { checkAvailabilityTool, confirmBookingTool, hotelInfoTool, paymentLinkTool } from './read-tools';

export function buildTools(): Tool[] {
  return [
    checkAvailabilityTool,
    confirmBookingTool,
    createBookingTool,
    paymentLinkTool,
    cancelBookingTool,
    hotelInfoTool,
    escalateTool,
    replyTool,
  ];
}
