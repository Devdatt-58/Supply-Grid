import { HealthController } from './health.controller';

describe('HealthController', () => {
  describe('live', () => {
    it('returns the liveness status', () => {
      const controller = new HealthController();

      expect(controller.live()).toStrictEqual({ status: 'ok' });
    });
  });
});
