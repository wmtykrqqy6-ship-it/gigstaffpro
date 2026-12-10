// The bell's notifications (NotificationsModal): built from the data App
// already has loaded. App filters out the ones this user dismissed.
import { formatTime, parseDateSafe } from './dateHelpers';
import { getPositionLabel, isAssignmentFilled } from './positionHelpers';

export function buildNotifications({
  userRole,
  assignments,
  workers,
  events,
  loggedInWorker,
  standbyPromotions,
  workerMessages,
  timeFormat,
  navigate,
  goWorkerTab,
  setSelectedEvent,
  setShowAssignModal,
  setOpenMessage,
}) {
    const newNotifications = [];
    const now = new Date();

    if (userRole === 'admin') {
      // Admin notifications

      // 1. Pending applications — only show if less than 3 days old
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const pendingApps = assignments.filter(a => {
        if (a.status !== 'pending') return false;
        const appliedAt = new Date(a.applied_at || a.created_at);
        return appliedAt >= threeDaysAgo;
      });
      pendingApps.forEach(app => {
        const worker = workers.find(w => w.id === app.worker_id);
        const event = events.find(e => e.id === app.event_id);
        if (worker && event) {
          newNotifications.push({
            id: `pending-${app.id}`,
            type: 'application',
            title: 'New Application',
            message: `${worker.name} applied for ${event.name}`,
            timestamp: app.applied_at || app.created_at,
            action: () => navigate('applications')
          });
        }
      });

      // 2. New worker signups (last 7 days)
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      workers.forEach(worker => {
        if (!worker.created_at) return;
        if (new Date(worker.created_at) >= sevenDaysAgo) {
          newNotifications.push({
            id: `new-worker-${worker.id}`,
            type: 'new_worker',
            title: 'New Worker Signed Up',
            message: `${worker.name} created an account`,
            timestamp: worker.created_at,
            action: () => navigate('staff')
          });
        }
      });

      // 2b. Standby auto-promotions (last 7 days) — surfaces promote-standby.js
      // running unattended (e.g. a worker self-cancelling) so admins notice
      // it happened instead of only finding out by spotting the roster change.
      standbyPromotions.forEach(promo => {
        const worker = workers.find(w => w.id === promo.worker_id);
        const event = events.find(e => e.id === promo.event_id);
        if (worker && event) {
          newNotifications.push({
            id: `standby-promo-${promo.id}`,
            type: 'standby_promotion',
            title: 'Standby Worker Auto-Promoted',
            message: `${worker.name} was moved from standby to ${getPositionLabel(promo.position)} for ${event.name}`,
            timestamp: promo.promoted_at,
            action: () => navigate('events')
          });
        }
      });

      // 3. Understaffed events — 7 days out and 24 hours out, with per-position detail
      events.forEach(event => {
        if (event.status === 'cancelled' || event.status === 'archived' || event.status === 'completed') return;
        if (!event.positions || event.positions.length === 0) return;
        const [ey, em, ed] = (event.date || '').split('-').map(Number);
        if (!ey) return;
        const eventDate = new Date(ey, em - 1, ed);
        let hoursUntil = (eventDate - now) / (1000 * 60 * 60);
        if (event.time) {
          const [th, tm] = event.time.split(':').map(Number);
          hoursUntil = (new Date(ey, em - 1, ed, th, tm || 0) - now) / (1000 * 60 * 60);
        }
        if (hoursUntil < 0) return;

        const is24h = hoursUntil <= 24;
        const is7day = hoursUntil <= 7 * 24;
        if (!is24h && !is7day) return;

        // Compute unfilled per position
        const unfilledPositions = event.positions.map(pos => {
          const posKey = pos.key || pos.name;
          const filled = assignments.filter(a =>
            a.event_id === event.id &&
            isAssignmentFilled(a.status) &&
            (a.position === posKey || a.position === pos.key || a.position === pos.name)
          ).length;
          const open = (pos.count || 1) - filled;
          // getPositionLabel handles key lookup; pos.label is the stored label from event creation
          const label = getPositionLabel(posKey) !== posKey
            ? getPositionLabel(posKey)
            : (pos.label || posKey);
          return open > 0 ? `${label} ×${open}` : null;
        }).filter(Boolean);

        if (unfilledPositions.length === 0) return;

        const tier = is24h ? '24h' : '7day';
        const daysUntil = Math.ceil(hoursUntil / 24);
        const timeLabel = is24h
          ? (hoursUntil < 1 ? 'in under 1 hour' : `in ${Math.round(hoursUntil)}h`)
          : `in ${daysUntil} day${daysUntil !== 1 ? 's' : ''}`;

        newNotifications.push({
          id: `understaffed-${tier}-${event.id}`,
          type: 'warning',
          title: is24h ? 'Understaffed · Under 24h' : 'Understaffed · 7 Days',
          message: `${event.name} (${timeLabel}): ${unfilledPositions.join(', ')} open`,
          timestamp: new Date().toISOString(),
          action: () => {
            setSelectedEvent(event);
            setShowAssignModal(true);
          }
        });
      });

    } else if (userRole === 'worker' && loggedInWorker) {
      // Worker notifications

      // 0. Messages from the office (Message Staff), newest first
      workerMessages.forEach(m => {
        newNotifications.push({
          id: `msg-${m.id}`,
          type: 'message',
          title: m.title,
          message: m.body,
          timestamp: m.created_at,
          action: () => setOpenMessage(m) // full message + the event it's about
        });
      });
      
      // 1. Upcoming events within 24 hours
      const workerAssignments = assignments.filter(a => 
        a.worker_id === loggedInWorker.id && 
        a.status === 'approved'
      );

      workerAssignments.forEach(assignment => {
        const event = events.find(e => e.id === assignment.event_id);
        if (event) {
          const eventDate = parseDateSafe(event.date);
          const hoursUntil = (eventDate - now) / (1000 * 60 * 60);
          
          if (hoursUntil > 0 && hoursUntil <= 24) {
            const eventDay = parseDateSafe(event.date).toISOString().split('T')[0];
            newNotifications.push({
              id: `reminder-${assignment.id}-${eventDay}`,
              type: 'reminder',
              title: 'Event Tomorrow!',
              message: `${event.name} at ${formatTime(event.time, timeFormat)}`,
              timestamp: new Date().toISOString(),
              action: () => goWorkerTab('myevents') // their shift cards
            });
          }
        }
      });

      // 2. Recent approvals (last 7 days)
      const recentApprovals = assignments.filter(a => 
        a.worker_id === loggedInWorker.id && 
        a.status === 'approved' &&
        a.updated_at
      );

      recentApprovals.forEach(assignment => {
        const updatedDate = new Date(assignment.updated_at);
        const daysAgo = (now - updatedDate) / (1000 * 60 * 60 * 24);
        
        if (daysAgo <= 7) {
          const event = events.find(e => e.id === assignment.event_id);
          if (event) {
            // Use date-truncated ID so dismissal persists across reloads
            const approvalDay = updatedDate.toISOString().split('T')[0];
            newNotifications.push({
              id: `approved-${assignment.id}-${approvalDay}`,
              type: 'success',
              title: 'Application Approved!',
              message: `You're confirmed for ${event.name}`,
              timestamp: assignment.updated_at,
              action: () => goWorkerTab('myevents')
            });
          }
        }
      });
    }
  return newNotifications;
}
