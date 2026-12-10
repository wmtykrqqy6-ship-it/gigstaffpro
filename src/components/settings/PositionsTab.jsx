import React, { useState } from 'react';
import { Plus, Edit, Trash2, CheckCircle, XCircle } from 'lucide-react';
import { supabase } from '../../supabaseClient';
import { useConfirm } from '../ui/ConfirmDialog';
import { useToast } from '../ui/Toast';

// Settings > Pay > Positions: the position types used for staffing and worker skills.
export default function PositionsTab({ positions, onUpdatePositions }) {
  const confirm = useConfirm();
  const notify = useToast();
  const [newPosition, setNewPosition] = useState('');
  const [editingPosition, setEditingPosition] = useState(null);
  const [editValue, setEditValue] = useState('');
  const [saving, setSaving] = useState(false);

  const savePositions = async (updatedPositions) => {
    setSaving(true);
    try {
      // Sort alphabetically by label
      const sortedPositions = [...updatedPositions].sort((a, b) => {
        const labelA = a.label || a;
        const labelB = b.label || b;
        return labelA.localeCompare(labelB);
      });
      
      // Check if settings exist
      const { data: existingSettings } = await supabase
        .from('settings')
        .select('*')
        .eq('setting_key', 'positions')
        .single();

      if (existingSettings) {
        // Update existing
        const { error } = await supabase
          .from('settings')
          .update({ 
            setting_value: sortedPositions,
            updated_at: new Date().toISOString()
          })
          .eq('setting_key', 'positions');
        
        if (error) throw error;
      } else {
        // Insert new
        const { error } = await supabase
          .from('settings')
          .insert([{
            setting_key: 'positions',
            setting_value: sortedPositions
          }]);
        
        if (error) throw error;
      }

      onUpdatePositions(sortedPositions);
      notify('Positions updated successfully!');
    } catch (error) {
      notify('Error saving positions: ' + error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleAddPosition = async () => {
    if (!newPosition.trim()) {
      notify('Please enter a position name');
      return;
    }
    
    const newKey = newPosition.trim().toLowerCase().replace(/\s+/g, '_');
    const newLabel = newPosition.trim();
    
    if (positions.some(p => p.key === newKey)) {
      notify('This position already exists');
      return;
    }
    
    const updatedPositions = [...positions, { key: newKey, label: newLabel }];
    await savePositions(updatedPositions);
    setNewPosition('');
  };

  const handleDeletePosition = async (position) => {
    const label = position.label || position;
    if (!(await confirm(`Are you sure you want to delete "${label}"?`))) return;
    
    const posKey = position.key || position;
    const updatedPositions = positions.filter(p => p.key !== posKey);
    await savePositions(updatedPositions);
  };

  const handleEditPosition = (position) => {
    setEditingPosition(position.key || position);
    setEditValue(position.label || position);
  };

  const handleSaveEdit = async () => {
    if (!editValue.trim()) {
      notify('Position name cannot be empty');
      return;
    }
    
    const newLabel = editValue.trim();
    
    const updatedPositions = positions.map(p => {
      if (p.key === editingPosition) {
        return { ...p, label: newLabel };
      }
      return p;
    });
    
    await savePositions(updatedPositions);
    setEditingPosition(null);
    setEditValue('');
  };

  const handleCancelEdit = () => {
    setEditingPosition(null);
    setEditValue('');
  };

  return (
    <div className="bg-white rounded-lg shadow p-6">
      <h3 className="text-xl font-bold text-gray-900 mb-2">Position Types</h3>
      <p className="text-sm text-gray-600 mb-4">
        Customize the positions available in your system. These are used for event staffing, worker skills, and assignment matching.
      </p>
      <p className="text-sm text-blue-600 bg-blue-50 p-3 rounded mb-6">
        💡 Adding a new position like "Baccarat Dealer" immediately makes it available as both an event position and a worker skill.
      </p>

      {/* Add New Position */}
      <div className="mb-6">
        <label className="block text-sm font-medium text-gray-700 mb-2">Add New Position</label>
        <div className="flex space-x-2">
          <input
            type="text"
            value={newPosition}
            onChange={(e) => setNewPosition(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && handleAddPosition()}
            className="flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
            placeholder="e.g., Baccarat Dealer"
            disabled={saving}
          />
          <button
            onClick={handleAddPosition}
            disabled={saving}
            className="bg-red-900 text-white px-6 py-2 rounded-lg hover:bg-red-800 disabled:bg-gray-400 flex items-center space-x-2"
          >
            <Plus size={18} />
            <span>Add</span>
          </button>
        </div>
      </div>

      {/* Existing Positions */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2">Current Positions ({positions.length})</label>
        <div className="space-y-2">
          {positions.length === 0 ? (
            <p className="text-gray-500 text-sm py-4">No positions configured yet.</p>
          ) : (
            positions.map((position, idx) => {
              const posLabel = position.label || position;
              const posKey = position.key || position.toLowerCase().replace(/\s+/g, '_');
              const isEditing = editingPosition === posKey;
              return (
                <div key={idx} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg border border-gray-200">
                  {isEditing ? (
                    <>
                      <input
                        type="text"
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        onKeyPress={(e) => e.key === 'Enter' && handleSaveEdit()}
                        className="flex-1 px-3 py-1 border border-gray-300 rounded focus:ring-2 focus:ring-red-500"
                        autoFocus
                      />
                      <div className="flex space-x-2 ml-3">
                        <button onClick={handleSaveEdit} className="text-green-600 hover:text-green-800 p-1 hover:bg-green-50 rounded"><CheckCircle size={20} /></button>
                        <button onClick={handleCancelEdit} className="text-gray-600 hover:text-gray-800 p-1 hover:bg-gray-200 rounded"><XCircle size={20} /></button>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="font-medium text-gray-900">{posLabel}</span>
                      <div className="flex space-x-2">
                        <button onClick={() => handleEditPosition(position)} className="text-blue-600 hover:text-blue-800 p-1 hover:bg-blue-50 rounded"><Edit size={18} /></button>
                        <button onClick={() => handleDeletePosition(position)} className="text-red-600 hover:text-red-800 p-1 hover:bg-red-50 rounded"><Trash2 size={18} /></button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
