export type BookingNotificationType =
  | 'booking.created'
  | 'booking.cancelled'
  | 'booking.status_changed';

export interface BookingNotification {
  type: BookingNotificationType;
  bookingId: number;
  message: string;
}
