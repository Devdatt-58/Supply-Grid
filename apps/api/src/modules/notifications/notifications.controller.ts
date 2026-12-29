import { Body,Controller,Get,Header,HttpCode,Param,Patch,Post,Query,Req,UseGuards } from '@nestjs/common';
import { notificationFilterSchema,notificationPreferenceChangeSchema,organizationIdSchema,
  type NotificationFilter,type NotificationPreferenceChange } from '@supplygrid/contracts';
import { ZodValidationPipe } from '../../http/boundary';
import { AccountSessionGuard,type AccountRequest } from '../auth/account-session.guard';
import { NotificationsService } from './notifications.service';

const id=new ZodValidationPipe(organizationIdSchema);

@Controller('organizations/:orgId')
@UseGuards(AccountSessionGuard)
export class NotificationsController {
  constructor(private readonly notifications:NotificationsService) {}

  @Get('notifications')
  @Header('Cache-Control','no-store')
  list(@Req() req:AccountRequest,@Param('orgId',id) org:string,
    @Query(new ZodValidationPipe(notificationFilterSchema)) query:NotificationFilter) {
    return this.notifications.list(org,req.accountSession,query);
  }

  @Get('notifications/unread-count')
  @Header('Cache-Control','no-store')
  unread(@Req() req:AccountRequest,@Param('orgId',id) org:string) { return this.notifications.unread(org,req.accountSession); }

  @Patch('notifications/:id/read')
  read(@Req() req:AccountRequest,@Param('orgId',id) org:string,@Param('id',id) notice:string) {
    return this.notifications.read(org,req.accountSession,notice);
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  readAll(@Req() req:AccountRequest,@Param('orgId',id) org:string) { return this.notifications.read(org,req.accountSession,null); }

  @Get('notification-preferences')
  @Header('Cache-Control','no-store')
  preferences(@Req() req:AccountRequest,@Param('orgId',id) org:string) { return this.notifications.preferences(org,req.accountSession); }

  @Patch('notification-preferences')
  update(@Req() req:AccountRequest,@Param('orgId',id) org:string,
    @Body(new ZodValidationPipe(notificationPreferenceChangeSchema)) input:NotificationPreferenceChange) {
    return this.notifications.preferences(org,req.accountSession,input);
  }
}
