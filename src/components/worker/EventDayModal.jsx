import React from 'react';
import { Calendar, ChevronDown, Clock, MapPin, XCircle, CheckCircle, MessageSquare, X, Users } from 'lucide-react';
import { parseDateSafe, formatTime } from '../../utils/dateHelpers';
import { getPositionLabel, positionMatches, isAssignmentFilled } from '../../utils/positionHelpers';
import MeetingPointCard from '../MeetingPointCard';
import { isHostPosition } from '../../utils/meetingPoint';
import { amountOwed, tipOf } from '../../utils/tipHelpers';
import CheckInSection from './CheckInSection';

// Worker portal: the pop-up listing the worker's shifts on a calendar day,
// with the team, meeting point, check-in and position switch for each.
export default function EventDayModal({
  assignments,
  cancelAssignment,
  cancelRequested,
  checkIn,
  checkIns,
  checkingIn,
  currentWorker,
  expandedRoster,
  getEventTeam,
  handleCheckIn,
  handleManualCheckIn,
  manualCheckInInfo,
  manualNotes,
  paymentTrackingEnabled,
  selectedEventModal,
  setExpandedRoster,
  setManualNotes,
  setSelectedEventModal,
  setShowManualCheckIn,
  showManualCheckIn,
  switchPosition,
  timeFormat
}) {
  return (
    <>
      {selectedEventModal && selectedEventModal.length > 0 && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-2xl font-bold text-gray-900">
                  Events on {parseDateSafe(selectedEventModal[0].event.date).toLocaleDateString('en-US', { 
                    weekday: 'long',
                    month: 'long', 
                    day: 'numeric',
                    year: 'numeric'
                  })}
                </h3>
                <button 
                  onClick={() => setSelectedEventModal(null)}
                  className="text-gray-400 hover:text-gray-600"
                >
                  <X size={24} />
                </button>
              </div>

              <div className="space-y-4">
                {selectedEventModal
                  .sort((a, b) => {
                    // Sort by start time (earliest first)
                    const timeA = a.event.time || '00:00';
                    const timeB = b.event.time || '00:00';
                    return timeA.localeCompare(timeB);
                  })
                  .map((assignment, idx) => {
                  const eventDate = parseDateSafe(assignment.event.date);
                  const today = new Date();

                  // Normalize both dates to midnight for accurate comparison
                  const eventDateOnly = new Date(eventDate.getFullYear(), eventDate.getMonth(), eventDate.getDate());
                  const todayOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

                  const daysUntil = Math.ceil((eventDateOnly - todayOnly) / (1000 * 60 * 60 * 24));
                  const isToday = daysUntil === 0;
                  const isTomorrow = daysUntil === 1;
                  const canCancel = daysUntil >= 7;

                  return (
                    <div 
                      key={idx}
                      className={`border-l-4 p-4 rounded-r-lg ${
                        isToday ? 'bg-red-50 border-red-500' : 
                        isTomorrow ? 'bg-yellow-50 border-yellow-500' : 
                        'bg-gray-50 border-blue-500'
                      }`}
                    >
                      <div className="flex justify-between items-start mb-2">
                        <div className="flex-1">
                          <div className="flex items-center space-x-2 mb-1">
                            <h4 className="font-bold text-gray-900 text-lg">{assignment.event.name}</h4>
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
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3 text-sm text-gray-700">
                        <div className="flex items-center space-x-2">
                          <Clock size={16} className="text-gray-500" />
                          <span className="font-medium">
                            {formatTime(assignment.event.time, timeFormat)}{assignment.event.end_time ? ` - ${formatTime(assignment.event.end_time, timeFormat)}` : ''}
                          </span>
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
                        <a
                          href={`/api/calendar-event?event_id=${assignment.event_id}&position=${encodeURIComponent(getPositionLabel(assignment.position))}`}
                          className="text-blue-600 hover:text-blue-800 text-sm font-medium inline-flex items-center space-x-1"
                        >
                          <Calendar size={14} />
                          <span>Add to Calendar</span>
                        </a>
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
                      </div>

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
                        <div className="mt-2 text-sm">
                          <span className="font-medium text-gray-700">Dress Code:</span>
                          <span className="text-gray-900 ml-2">{assignment.event.dress_code}</span>
                        </div>
                      )}

                      {assignment.event.parking && (
                        <div className="mt-2 text-sm">
                          <span className="font-medium text-gray-700">Parking:</span>
                          <span className="text-gray-900 ml-2">{assignment.event.parking}</span>
                        </div>
                      )}

                      {assignment.event.notes && (
                        <div className="mt-3 pt-3 border-t text-sm">
                          <p className="font-medium text-gray-700 mb-1">Important Notes:</p>
                          <p className="text-gray-900">{assignment.event.notes}</p>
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

                  {/* Check-in Button */}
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
                                        onClick={() => {
                                          switchPosition(assignment, posKey);
                                          setSelectedEventModal(null); // Close modal after switch
                                        }}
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
                      <div className="mt-3 pt-3 border-t flex items-center justify-between">
                        {daysUntil >= 0 && (
                          <button
                            onClick={() => {
                              cancelAssignment(assignment);
                              setSelectedEventModal(null); // Close modal; the Can't make it form opens
                            }}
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

                      {paymentTrackingEnabled && amountOwed(assignment) > 0 && (
                        <div className="mt-3 pt-3 border-t">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-medium text-gray-700">Your Pay:</span>
                            <span className="text-lg font-bold text-green-600">${amountOwed(assignment).toFixed(2)}</span>
                          </div>
                          <div className="text-xs text-gray-600 mt-1">
                            {assignment.hours} hrs • Base: ${(assignment.base_pay || 0).toFixed(2)} • Travel: ${(assignment.travel_pay || 0).toFixed(2)}{tipOf(assignment) > 0 && ` • Tips: $${tipOf(assignment).toFixed(2)}`}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                onClick={() => setSelectedEventModal(null)}
                className="w-full mt-6 bg-gray-200 text-gray-700 px-6 py-3 rounded-lg hover:bg-gray-300 font-medium"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
