/**
 * Realtime Notifications Hook
 * Subscribes to notification updates and provides notification management
 */

import { useEffect, useState, useCallback, useId, useRef } from 'react'
import { supabase } from '@/lib/supabase'
import { toast } from 'sonner'
import type { NotificationAreaRecord } from '@/lib/notification-areas'

const NOTIFICATIONS_CHANGED = 'safawala-notifications-changed'

export interface Notification {
  id: string
  user_id: string
  franchise_id: string
  type: string
  title: string
  message: string
  priority: 'critical' | 'high' | 'medium' | 'low' | 'info'
  entity_type?: string
  entity_id?: string
  metadata?: Record<string, any>
  is_read: boolean
  is_archived: boolean
  read_at?: string
  action_url?: string
  action_label?: string
  created_at: string
  updated_at: string
}

interface UseNotificationsReturn {
  notifications: Notification[]
  unreadCount: number
  unreadNotifications: NotificationAreaRecord[]
  loading: boolean
  markAsRead: (notificationId: string) => Promise<void>
  markAllAsRead: () => Promise<void>
  archiveNotification: (notificationId: string) => Promise<void>
  deleteNotification: (notificationId: string) => Promise<void>
  refreshNotifications: () => Promise<void>
}

export function useNotifications({ notifyOnInsert = true } = {}): UseNotificationsReturn {
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [loading, setLoading] = useState(true)
  const [unreadNotifications, setUnreadNotifications] = useState<NotificationAreaRecord[]>([])
  const channelId = useId()
  const refreshVersion = useRef(0)

  // Calculate unread count
  const unreadCount = unreadNotifications.length

  // Fetch notifications
  const refreshNotifications = useCallback(async () => {
    const version = ++refreshVersion.current
    try {
      const { data: userData } = await supabase.auth.getUser()
      if (!userData.user) {
        if (version === refreshVersion.current) {
          setNotifications([])
          setUnreadNotifications([])
        }
        return
      }

      const userId = userData.user.id
      const list = await supabase.from('notifications').select('*')
        .eq('user_id', userId).eq('is_archived', false)
        .order('created_at', { ascending: false }).limit(50)
      if (list.error) throw list.error

      // Keep the existing 50-record inbox, but obtain every unread record for counts.
      const unread: NotificationAreaRecord[] = []
      const pageSize = 500
      for (let offset = 0; ; offset += pageSize) {
        const page = await supabase.from('notifications')
          .select('id,type,entity_type,action_url,is_read,is_archived')
          .eq('user_id', userId).eq('is_read', false).eq('is_archived', false)
          .order('id', { ascending: true }).range(offset, offset + pageSize - 1)
        if (page.error) throw page.error
        unread.push(...(page.data || []))
        if (!page.data || page.data.length < pageSize) break
      }

      if (version === refreshVersion.current) {
        setNotifications(list.data || [])
        setUnreadNotifications(unread)
      }
    } catch (error) {
      console.error('Error fetching notifications:', error)
    } finally {
      if (version === refreshVersion.current) setLoading(false)
    }
  }, [])

  // Mark single notification as read
  const markAsRead = useCallback(async (notificationId: string) => {
    try {
      const { error } = await supabase
        .from('notifications')
        .update({
          is_read: true,
          read_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq('id', notificationId)

      if (error) throw error

      // Update local state
      setNotifications((prev) =>
        prev.map((n) =>
          n.id === notificationId
            ? { ...n, is_read: true, read_at: new Date().toISOString() }
            : n
        )
      )
    } catch (error) {
      console.error('Error marking notification as read:', error)
      toast.error('Failed to mark notification as read')
    }
  }, [])

  // Mark all notifications as read
  const markAllAsRead = useCallback(async () => {
    try {
      const { data: userData } = await supabase.auth.getUser()
      if (!userData.user) return

      const { error } = await supabase
        .from('notifications')
        .update({
          is_read: true,
          read_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq('user_id', userData.user.id)
        .eq('is_read', false)

      if (error) throw error

      // Update local state
      setNotifications((prev) =>
        prev.map((n) => ({
          ...n,
          is_read: true,
          read_at: new Date().toISOString()
        }))
      )

      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
      toast.success('All notifications marked as read')
    } catch (error) {
      console.error('Error marking all notifications as read:', error)
      toast.error('Failed to mark all notifications as read')
    }
  }, [])

  // Archive notification (soft delete)
  const archiveNotification = useCallback(async (notificationId: string) => {
    try {
      const { error } = await supabase
        .from('notifications')
        .update({
          is_archived: true,
          updated_at: new Date().toISOString()
        })
        .eq('id', notificationId)

      if (error) throw error

      // Remove from local state
      setNotifications((prev) => prev.filter((n) => n.id !== notificationId))

      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
      toast.success('Notification archived')
    } catch (error) {
      console.error('Error archiving notification:', error)
      toast.error('Failed to archive notification')
    }
  }, [])

  // Delete notification (hard delete)
  const deleteNotification = useCallback(async (notificationId: string) => {
    try {
      const { error } = await supabase
        .from('notifications')
        .delete()
        .eq('id', notificationId)

      if (error) throw error

      // Remove from local state
      setNotifications((prev) => prev.filter((n) => n.id !== notificationId))

      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
      toast.success('Notification deleted')
    } catch (error) {
      console.error('Error deleting notification:', error)
      toast.error('Failed to delete notification')
    }
  }, [])

  // Reuse the existing notification feed and keep sidebar/inbox instances in sync.
  useEffect(() => {
    let mounted = true
    let channel: ReturnType<typeof supabase.channel> | undefined
    const refresh = () => { if (mounted) void refreshNotifications() }
    const setup = async () => {
      const { data: userData } = await supabase.auth.getUser()
      if (!userData.user || !mounted) {
        if (mounted) setLoading(false)
        return
      }
      channel = supabase.channel(`notifications-${channelId}`)
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'notifications',
          filter: `user_id=eq.${userData.user.id}`,
        }, (payload: { new: Notification }) => {
          if (notifyOnInsert && payload.new.is_archived === false) {
            showToastNotification(payload.new, markAsRead)
          }
          refresh()
        })
        .on('postgres_changes', {
          event: 'UPDATE', schema: 'public', table: 'notifications',
          filter: `user_id=eq.${userData.user.id}`,
        }, refresh)
        .on('postgres_changes', {
          event: 'DELETE', schema: 'public', table: 'notifications',
        }, refresh)
        .subscribe((status: string) => {
          if (status === 'SUBSCRIBED') refresh()
        })
      refresh()
    }

    window.addEventListener(NOTIFICATIONS_CHANGED, refresh)
    window.addEventListener('focus', refresh)
    void setup()
    return () => {
      mounted = false
      refreshVersion.current++
      window.removeEventListener(NOTIFICATIONS_CHANGED, refresh)
      window.removeEventListener('focus', refresh)
      channel?.unsubscribe()
    }
  }, [refreshNotifications, channelId, notifyOnInsert, markAsRead])

  return {
    notifications,
    unreadCount,
    unreadNotifications,
    loading,
    markAsRead,
    markAllAsRead,
    archiveNotification,
    deleteNotification,
    refreshNotifications
  }
}

// Helper function to show toast notifications
function showToastNotification(notification: Notification, markAsRead: (id: string) => Promise<void>) {
  const icon = getPriorityIcon(notification.priority)
  const duration = getPriorityDuration(notification.priority)

  toast(notification.title, {
    description: notification.message,
    duration,
    action: notification.action_url
      ? {
          label: notification.action_label || 'View',
          onClick: async () => {
            await markAsRead(notification.id)
            window.location.href = notification.action_url!
          }
        }
      : undefined,
    icon
  })

  // Play sound for high/critical priority
  if (notification.priority === 'high' || notification.priority === 'critical') {
    playNotificationSound()
  }
}

function getPriorityIcon(priority: string): string {
  switch (priority) {
    case 'critical':
      return '🚨'
    case 'high':
      return '🔴'
    case 'medium':
      return '🟡'
    case 'low':
      return '🔵'
    default:
      return '📢'
  }
}

function getPriorityDuration(priority: string): number {
  switch (priority) {
    case 'critical':
      return 10000 // 10 seconds
    case 'high':
      return 7000 // 7 seconds
    case 'medium':
      return 5000 // 5 seconds
    default:
      return 4000 // 4 seconds
  }
}

function playNotificationSound() {
  try {
    const audio = new Audio('/notification-sound.mp3')
    audio.volume = 0.3
    audio.play().catch((e) => console.log('Could not play notification sound:', e))
  } catch (error) {
    console.log('Audio playback not supported')
  }
}
