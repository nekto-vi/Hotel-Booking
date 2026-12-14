import { IsDateString, IsOptional, IsString, Matches } from 'class-validator';

export class BookingAnalyticsQueryDto {
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateFrom: string;

  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateTo: string;

  @IsOptional()
  @IsString()
  statuses?: string;
}
