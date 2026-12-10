import React from 'react';
import { Calendar, ChevronDown, Clock, MapPin, XCircle, CheckCircle, MessageSquare, Users } from 'lucide-react';
import { parseDateSafe, formatTime } from '../../utils/dateHelpers';
import { getPositionLabel, positionMatches, isAssignmentFilled } from '../../utils/positionHelpers';
import MeetingPointCard from '../MeetingPointCard';
import { isHostPosition } from '../../utils/meetingPoint';
import { amountOwed, tipOf } from '../../utils/tipHelpers';
import CheckInSection from './CheckInSection';

// Worker portal: the worker's upcoming shifts, as a calendar on the
// Dashboard and as a list of shift cards on My Events.
export default function UpcomingShifts({
  assignments,
  cancelAssignment,
  cancelRequested,
  checkIn,
  checkIns,
  checkingIn,
  currentTab,
  currentWorker,
  expandedRoster,
  getEventTeam,
  handleCheckIn,
  handleManualCheckIn,
  manualCheckInInfo,
  manualNotes,
  onTabChange,
  openShiftCards,
  paymentTrackingEnabled,
  selectedDate,
  selectedEventModal,
  setExpandedRoster,
  setManualNotes,
  setOpenShiftCards,
  setSelectedDate,
  setSelectedEventModal,
  setShowManualCheckIn,
  showManualCheckIn,
  switchPosition,
  timeFormat,
  upcomingAssignments,
  workerAssignments
}) {
  return (
    <>
      <div className="bg-white rounded-lg shadow p-6">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-xl font-bold text-gray-900">{currentTab === 'myevents' ? 'Upcoming' : 'Your Schedule'}</h3>
          {currentTab !== 'myevents' && upcomingAssignments.length > 0 && (
            <button onClick={() => onTabChange?.('myevents')} className="text-sm font-medium text-red-900 hover:underline">
              List view ›
            </button>
          )}
        </div>

        {currentTab !== 'myevents' ? (
          /* Calendar View */
          <div>
            {/* Month Navigation */}
            <div className="flex items-center justify-between mb-4">
              <button
                onClick={() => { setSelectedDate(new Date(selectedDate.getFullYear(), selectedDate.getMonth() - 1)); setSelectedEventModal(null); }}
                className="p-2 hover:bg-gray-100 rounded"
              >
                <ChevronDown size={20} className="transform rotate-90" />
              </button>
              <h4 className="text-lg font-semibold">
                {selectedDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
              </h4>
              <button
                onClick={() => { setSelectedDate(new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1)); setSelectedEventModal(null); }}
                className="p-2 hover:bg-gray-100 rounded"
              >
                <ChevronDown size={20} className="transform -rotate-90" />
              </button>
            </div>

            {/* Calendar Grid */}
            <div className="grid grid-cols-7 gap-1">
              {['S','M','T','W','T','F','S'].map((day, i) => (
                <div key={i} className="text-center text-xs font-semibold text-gray-500 py-1">
                  {day}
                </div>
              ))}

              {(() => {
                const year = selectedDate.getFullYear();
                const month = selectedDate.getMonth();
                const firstDay = new Date(year, month, 1).getDay();
                const daysInMonth = new Date(year, month + 1, 0).getDate();
                const today = new Date();
                today.setHours(0, 0, 0, 0);

                const days = [];

                for (let i = 0; i < firstDay; i++) {
                  days.push(<div key={`empty-${i}`} className="aspect-square"></div>);
                }

                for (let day = 1; day <= daysInMonth; day++) {
                  const currentDate = new Date(year, month, day);
                  currentDate.setHours(0, 0, 0, 0);
                  const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

                  const dayAssignments = workerAssignments
                    .filter(a => {
                      if (!a.event || !a.event.date) return false;
                      return a.event.date.split('T')[0] === dateStr;
                    })
                    .sort((a, b) => (a.event.time || '').localeCompare(b.event.time || ''));

                  const isToday = currentDate.getTime() === today.getTime();
                  const isPast = currentDate < today;
                  const hasEvents = dayAssignments.length > 0;
                  const isSelected = selectedEventModal && selectedEventModal[0]?.event?.date?.split('T')[0] === dateStr;

                  days.push(
                    <div
                      key={day}
                      onClick={() => {
                        if (hasEvents) {
                          setSelectedEventModal(isSelected ? null : dayAssignments);
                        }
                      }}
                      className={`aspect-square border rounded-lg p-1 ${
                        isToday ? 'border-red-500 border-2 bg-red-50' :
                        isSelected ? 'border-blue-400 border-2 bg-blue-50' :
                        isPast ? 'bg-gray-50 border-gray-100' :
                        'border-gray-200 hover:bg-gray-50'
                      } ${hasEvents ? 'cursor-pointer' : ''} overflow-hidden`}
                    >
                      <div className={`text-xs font-semibold mb-0.5 ${isToday ? 'text-red-600' : isPast ? 'text-gray-400' : 'text-gray-900'}`}>{day}</div>
                      {dayAssignments.length > 0 && (
                        <div className="space-y-0.5">
                          {dayAssignments.slice(0, 2).map((assignment, idx) => (
                            <React.Fragment key={idx}>
                              <div
                                className="text-white bg-blue-500 rounded truncate block sm:hidden"
                                style={{ fontSize: '11px', padding: '2px 3px', lineHeight: 1.3 }}
                              >
                                {formatTime(assignment.event.time, timeFormat)}
                              </div>
                              <div
                                className="text-white bg-blue-500 rounded truncate text-xs px-1 py-0.5 leading-snug hidden sm:block"
                              >
                                {formatTime(assignment.event.time, timeFormat)} · {assignment.event.name}
                              </div>
                            </React.Fragment>
                          ))}
                          {dayAssignments.length > 2 && (
                            <div style={{ fontSize: '11px' }} className="text-gray-500 leading-none">
                              +{dayAssignments.length - 2}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                return days;
              })()}
            </div>

            {/* Selected Day Detail Panel */}
            {selectedEventModal && selectedEventModal.length > 0 && (
              <div className="mt-3 border-t pt-3 space-y-2">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                  {parseDateSafe(selectedEventModal[0].event.date).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
                </p>
                {selectedEventModal.map((assignment, idx) => (
                  <div key={idx} className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                    <p className="font-bold text-gray-900 text-sm">{assignment.event.name}</p>
                    <div className="flex flex-wrap gap-x-3 mt-1 text-xs text-gray-600">
                      {assignment.event.time && (
                        <span className="flex items-center gap-1">
                          <Clock size={11} />
                          {formatTime(assignment.event.time, timeFormat)}{assignment.event.end_time ? ` – ${formatTime(assignment.event.end_time, timeFormat)}` : ''}
                        </span>
                      )}
                      {assignment.event.venue && (
                        <span className="flex items-center gap-1">
                          <MapPin size={11} />
                          {assignment.event.venue}
                        </span>
                      )}
                    </div>
                    <span className="inline-block mt-1.5 text-xs bg-blue-200 text-blue-800 px-2 py-0.5 rounded font-medium">
                      {getPositionLabel(assignment.position)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Legend */}
            <div className="mt-4 flex items-center justify-center space-x-4 text-xs">
              <div className="flex items-center space-x-1.5">
                <div className="w-3.5 h-3.5 border-2 border-red-500 rounded"></div>
                <span className="text-gray-500">Today</span>
              </div>
              <div className="flex items-center space-x-1.5">
                <div className="w-1.5 h-1.5 rounded-full bg-blue-500"></div>
                <span className="text-gray-500">Your Events</span>
              </div>
            </div>
          </div>
        ) : (
          /* List View */
          <>
        {upcomingAssignments.length === 0 ? (
          <div className="text-center py-8">
            <Calendar size={48} className="mx-auto text-gray-300 mb-4" />
            <p className="text-gray-600">No upcoming events scheduled</p>
          </div>
        ) : (
          <div className="space-y-4">
            {upcomingAssignments.map(assignment => {
              const eventDate = parseDateSafe(assignment.event.date);
              const today = new Date();

              // Normalize both dates to midnight for accurate comparison
              const eventDateOnly = new Date(eventDate.getFullYear(), eventDate.getMonth(), eventDate.getDate());
              const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

              const daysUntil = Math.ceil((eventDateOnly - todayOnly) / (1000 * 60 * 60 * 24));
              const isToday = daysUntil === 0;
              const isTomorrow = daysUntil === 1;
              const canCancel = daysUntil >= 7;
              // Compact by default; today's shift starts open (meeting point, parking...)
              const isOpen = openShiftCards[assignment.id] ?? isToday;
              const toggleOpen = () => setOpenShiftCards(prev => ({ ...prev, [assignment.id]: !isOpen }));

              return (
                <div 
                  key={assignment.id} 
                  className={`border-l-4 p-4 rounded-r-lg ${
                    isToday ? 'bg-red-50 border-red-500' : 
                    isTomorrow ? 'bg-yellow-50 border-yellow-500' : 
                    'bg-gray-50 border-blue-500'
                  }`}
                >
                  <div className="flex justify-between items-start mb-2">
                    <div className="flex-1">
                      <div className="flex items-center space-x-2 mb-1">
                        <h4 className="font-bold text-gray-900">{assignment.event.name}</h4>
                        {isToday && (
                          <span className="bg-red-500 text-white text-xs px-2 py-1 rounded font-semibold">
                            TODAY
                          </span>
                        )}
                        {isTomorrow && (
                          <span className="bg-yellow-500 text-white text-xs px-2 py-1 rounded font-semibold">
                            TOMORROW
                          </span>
                        )}
                      </div>
                      <span className="bg-red-900 text-white text-xs px-2 py-1 rounded font-medium">{getPositionLabel(assignment.position)}</span>
                    </div>
                    {paymentTrackingEnabled && amountOwed(assignment) > 0 && (
                      <span className="text-base font-bold text-green-600 flex-shrink-0 ml-2">${amountOwed(assignment).toFixed(2)}</span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-1 md:gap-3 mt-2 text-sm text-gray-700">
                    <div className="flex items-center space-x-2">
                      <Calendar size={16} className="text-gray-500" />
                      <span>
                        {parseDateSafe(assignment.event.date).toLocaleDateString('en-US', { 
                          weekday: 'short',
                          month: 'short', 
                          day: 'numeric' 
                        })}
                      </span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Clock size={16} className="text-gray-500" />
                      <span>{formatTime(assignment.event.time, timeFormat)}{assignment.event.end_time ? ` - ${formatTime(assignment.event.end_time, timeFormat)}` : ''}</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <MapPin size={16} className="text-gray-500" />
                      <span>
                        {assignment.event.venue}
                        {assignment.event.room && <span className="text-gray-600"> - {assignment.event.room}</span>}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center flex-wrap gap-x-4 gap-y-2">
                    {assignment.checked_in_at ? (
                      <span className="text-green-700 text-sm font-medium inline-flex items-center space-x-1">
                        <CheckCircle size={14} />
                        <span>Checked in</span>
                      </span>
                    ) : isToday ? (
                      <button
                        onClick={() => checkIn(assignment)}
                        className="bg-green-600 hover:bg-green-700 text-white text-sm font-medium px-3 py-1 rounded inline-flex items-center space-x-1"
                      >
                        <CheckCircle size={14} />
                        <span>Check In</span>
                      </button>
                    ) : null}
                    <button
                      onClick={toggleOpen}
                      className="ml-auto text-sm font-medium text-gray-700 hover:text-gray-900 inline-flex items-center gap-1"
                      aria-expanded={isOpen}
                    >
                      {isOpen ? 'Hide details' : 'Details'}
                      <ChevronDown size={16} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                  </div>

                  {/* GPS check-in (shows itself only around shift time) */}
                  <CheckInSection
                    assignment={assignment}
                    checkIns={checkIns}
                    checkingIn={checkingIn}
                    showManualCheckIn={showManualCheckIn}
                    manualNotes={manualNotes}
                    setManualNotes={setManualNotes}
                    setShowManualCheckIn={setShowManualCheckIn}
                    handleCheckIn={handleCheckIn}
                    handleManualCheckIn={handleManualCheckIn}
                    manualCheckInInfo={manualCheckInInfo}
                  />

                  {isOpen && (<>
                  <a
                    href={`/api/calendar-event?event_id=${assignment.event_id}&position=${encodeURIComponent(getPositionLabel(assignment.position))}`}
                    className="mt-3 text-blue-600 hover:text-blue-800 text-sm font-medium inline-flex items-center space-x-1"
                  >
                    <Calendar size={14} />
                    <span>Add to Calendar</span>
                  </a>

                  {assignment.event.address && (
                    <div className="mt-3 p-3 bg-white rounded border border-gray-200">
                      <p className="text-sm font-semibold text-gray-700 mb-1">Address:</p>
                      <p className="text-sm text-gray-900">{assignment.event.address}</p>
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(assignment.event.address)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:text-blue-800 text-sm font-medium mt-2 inline-flex items-center space-x-1"
                      >
                        <MapPin size={14} />
                        <span>Open in Google Maps</span>
                      </a>
                    </div>
                  )}

                  {assignment.event.dress_code && (
                    <div className="mt-2 text-sm text-gray-600">
                      <span className="font-medium">Dress Code:</span> {assignment.event.dress_code}
                    </div>
                  )}

                  {assignment.event.parking && (
                    <div className="mt-2 text-sm text-gray-600">
                      <span className="font-medium">Parking:</span> {assignment.event.parking}
                    </div>
                  )}

                  {assignment.event.notes && (
                    <div className="mt-3 pt-3 border-t text-sm text-gray-600">
                      <span className="font-medium">Notes:</span> {assignment.event.notes}
                    </div>
                  )}

                  {/* Meeting Point -- the Host can drop the pin on site */}
                  <MeetingPointCard
                    event={assignment.event}
                    worker={currentWorker}
                    canSet={isHostPosition(assignment.position) && isAssignmentFilled(assignment.status)}
                    className="mt-3"
                  />

                  {/* Team roster — who else is confirmed for this event */}
                  {(() => {
                    const team = getEventTeam(assignment.event_id);
                    if (team.length === 0) return null;
                    const isExpanded = expandedRoster.has(assignment.id);
                    return (
                      <div className="mt-3 pt-3 border-t border-gray-200">
                        <button
                          onClick={() => setExpandedRoster(prev => {
                            const next = new Set(prev);
                            next.has(assignment.id) ? next.delete(assignment.id) : next.add(assignment.id);
                            return next;
                          })}
                          className="flex items-center justify-between w-full text-sm font-semibold text-gray-700 hover:text-gray-900"
                        >
                          <span className="flex items-center space-x-2">
                            <Users size={15} />
                            <span>Who's Working ({team.length})</span>
                          </span>
                          <ChevronDown size={16} className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                        </button>
                        {isExpanded && (
                          <div className="mt-2 space-y-1.5">
                            {team.map(a => (
                              <div key={a.id} className="flex items-center justify-between text-sm bg-white border border-gray-200 rounded px-3 py-1.5">
                                <span className="text-gray-900 font-medium">{a.worker.name}{a.worker.is_host ? ' 🎯' : ''}</span>
                                <span className="text-gray-500 text-xs">{getPositionLabel(a.position)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Pay & Travel Pay */}
                  {paymentTrackingEnabled && amountOwed(assignment) > 0 && (
                    <div className="mt-3 pt-3 border-t border-gray-200">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-gray-700">Your Pay:</span>
                        <span className="text-lg font-bold text-green-600">${amountOwed(assignment).toFixed(2)}</span>
                      </div>
                      <div className="text-xs text-gray-600 mt-1">
                        {assignment.hours} hrs • Base: ${(assignment.base_pay || 0).toFixed(2)} • Travel: ${(assignment.travel_pay || 0).toFixed(2)}{tipOf(assignment) > 0 && ` • Tips: $${tipOf(assignment).toFixed(2)}`}
                      </div>
                    </div>
                  )}

                  {/* Switch Position Section */}
                  {(() => {
                    // Get available positions for this event
                    const eventPositions = assignment.event.positions || [];
                    const eventAssignments = assignments.filter(a => a.event_id === assignment.event.id && isAssignmentFilled(a.status));

                    // Find positions worker is qualified for but not currently assigned to
                    const availablePositions = eventPositions
                      .filter(pos => {
                        const posKey = pos.key || pos.name || pos;
                        // Skip current position
                        if (posKey === assignment.position) return false;

                        // Check if worker has the skill
                        const hasSkill = currentWorker.skills?.some(skill => positionMatches(skill, posKey));
                        if (!hasSkill) return false;

                        // Check if position has space
                        const assignedCount = eventAssignments.filter(a => a.position === posKey).length;
                        const needed = pos.count || 0;
                        return assignedCount < needed;
                      });

                    if (availablePositions.length === 0) return null;

                    return (
                      <div className="mt-3 pt-3 border-t">
                        <p className="text-sm font-medium text-gray-700 mb-2 flex items-center space-x-1">
                          <MessageSquare size={14} />
                          <span>Switch to different position?</span>
                        </p>
                        <div className="space-y-2">
                          {availablePositions.map(pos => {
                            const posKey = pos.key || pos.name || pos;
                            const posLabel = getPositionLabel(posKey);
                            const assignedCount = eventAssignments.filter(a => a.position === posKey).length;
                            const needed = pos.count || 0;

                            return (
                              <div key={posKey} className="flex items-center justify-between p-2 bg-white rounded border border-gray-200">
                                <div>
                                  <p className="text-sm font-medium text-gray-900">{posLabel}</p>
                                  <p className="text-xs text-gray-500">{assignedCount} of {needed} spots filled</p>
                                </div>
                                {canCancel ? (
                                  <button
                                    onClick={() => switchPosition(assignment, posKey)}
                                    className="text-blue-600 hover:text-blue-800 text-xs font-medium px-3 py-1 bg-blue-50 rounded hover:bg-blue-100"
                                  >
                                    Switch
                                  </button>
                                ) : (
                                  <span className="text-xs text-gray-400">Contact admin</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Cancel Button */}
                  <div className="mt-4 pt-4 border-t flex items-center justify-between">
                    {daysUntil >= 0 && (
                      <button
                        onClick={() => cancelAssignment(assignment)}
                        className="text-red-600 hover:text-red-800 text-sm font-medium flex items-center space-x-1"
                      >
                        <XCircle size={16} />
                        <span>{cancelRequested.has(assignment.id) ? 'Cancel requested' : "Can't make it"}</span>
                      </button>
                    )}
                    <div className="text-xs text-gray-500">
                      {daysUntil} day{daysUntil !== 1 ? 's' : ''} away
                    </div>
                  </div>
                  </>)}
                </div>
              );
            })}
          </div>
        )}
        </>
        )}
      </div>
    </>
  );
}
