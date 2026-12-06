import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { ReactNode } from 'react';
import getBuyLogo from '../../assets/getbuy-logo.svg?url';
import getBuyLogoInverse from '../../assets/getbuy-logo-inverse.svg?url';
import { createServerReportedError, formatErrorForUser, type ClientErrorReport } from '../../lib/errorReporting';
import {
  getLoginErrorMessage,
  INVALID_EMAIL_ADDRESS_MESSAGE,
  isValidEmailAddress,
} from '../../supabase/functions/_shared/auth-validation';
import { ADMIN_ROLE_LABELS, STAFF_ROLES, getAdminTabs, isAdminRole, isStaffRole, type AdminRole, type AdminSectionIcon, type AdminTab, type StaffRole } from './adminAccess';
import { supabase, supabaseConfigured } from './supabase';
import { listSupportEmails, readSupportEmail, replyToSupportEmail, SupportEmailRequestError, type SupportEmailDetail, type SupportEmailSummary } from './supportEmailApi';

type Tab = AdminTab;
type PeopleRoleFilter = 'all' | 'buyer' | 'seller' | 'delivery';
type RiderFilter = 'all' | 'available' | 'offline' | 'verified' | 'needs-review';
type IconName = AdminSectionIcon | 'check' | 'arrow-right' | 'refresh' | 'search' | 'external';
type FinanceData = {
  collection_account: { bank_name: string; account_name: string; account_number: string } | null;
  payouts: Array<{
    id: string;
    order_id: string;
    beneficiary_id: string;
    payout_type: 'seller' | 'rider';
    amount: number;
    status: string;
    transfer_reference: string | null;
    monnify_transfer_status?: string;
    monnify_transfer_reference?: string | null;
    monnify_transfer_error?: string | null;
    created_at: string;
    beneficiary_name: string;
    beneficiary_email: string;
    store_names: string;
    bank_name: string | null;
    account_name: string | null;
    account_number: string | null;
    remittance_status: string;
  }>;
  remittances: Array<{
    id: string;
    order_id: string;
    rider_id: string;
    rider_name: string;
    rider_email: string;
    expected_amount: number;
    transfer_reference: string;
    status: string;
    submitted_at: string;
  }>;
};
type MonnifySellerSettlementQueueItem = {
  split_id: string;
  order_id: string;
  seller_name: string;
  seller_email: string;
  store_name: string;
  amount: number;
  payment_reference: string | null;
  buyer_paid_at: string | null;
};
type StoreRequest = {
  store_id: string;
  store_name: string;
  category: string;
  market_area: string;
  pickup_details: string;
  description: string;
  owner_name: string;
  owner_email: string;
  requested_at: string;
  storefront_photo_path: string | null;
  seller_id_path: string | null;
  storefront_photo_url?: string;
  seller_id_url?: string;
};
type StoreMonnifySubaccount = {
  store_id: string;
  sub_account_code: string;
};
type SupportIssue = {
  id: string;
  order_id: string;
  buyer_id: string;
  buyer_name?: string;
  issue_type: string;
  description: string;
  status: string;
  admin_note: string;
  created_at: string;
};
type SupportChatConversation = {
  id: string;
  customer_id: string;
  assigned_staff_id: string | null;
  status: 'open' | 'closed';
  last_message_at: string;
  updated_at: string;
};
type SupportChatMessage = {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  sender_type: 'customer' | 'staff' | 'bot';
  body: string;
  created_at: string;
};
type CancellationRequest = {
  id: string;
  order_id: string;
  buyer_id: string;
  buyer_name?: string;
  reason: string;
  status: string;
  admin_note: string;
  created_at: string;
};
type RefundRequest = {
  id: string;
  order_id: string;
  buyer_id: string;
  buyer_name?: string;
  amount: number;
  status: string;
  provider_reference: string | null;
  admin_note: string;
  created_at: string;
};
type RevenueTransaction = {
  date: string;
  type: string;
  order_id: string;
  amount: number;
  status: string;
  description: string;
};
type RevenueReport = {
  from: string;
  to: string;
  summary: {
    gross_collected: number;
    collected_orders: number;
    refunds_paid: number;
    refunds_pending: number;
    net_after_refunds: number;
    seller_paid: number;
    rider_paid: number;
    payouts_due: number;
  };
  transactions: RevenueTransaction[];
};
type ActivityLogEntry = {
  id: number;
  actor_id: string | null;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: Record<string, string | number | boolean | null>;
  created_at: string;
};
type StaffMember = {
  user_id: string;
  email: string;
  role: AdminRole;
  created_at: string;
};
type RiderRequest = {
  verification_id: string;
  rider_id: string;
  rider_name: string;
  rider_email: string;
  plate_number: string;
  plate_photo_path: string | null;
  roadworthiness_photo_path: string | null;
  driver_license_photo_path: string | null;
  requested_at: string;
  plate_photo_url?: string;
  roadworthiness_photo_url?: string;
  driver_license_photo_url?: string;
};
type Snapshot = {
  metrics: {
    buyers: number;
    stores: number;
    pending_verification: number;
    pending_rider_verification: number;
    live_orders: number;
    available_riders: number;
  };
  orders: Array<{
    id: string;
    status: string;
    total: number;
    payment_method: string;
    delivery_address: string;
    created_at: string;
    buyer_name: string;
    rider_name: string;
    item_count: number;
  }>;
  stores: Array<{
    id: string;
    name: string;
    category: string;
    market_area: string;
    owner_name: string;
    product_count: number;
    verification_status: string;
    created_at: string;
  }>;
  products: Array<{
    id: string;
    name: string;
    category: string;
    price: number;
    unit: string;
    stock_quantity: number;
    is_available: boolean;
    store_name: string;
  }>;
  users: Array<{ id: string; full_name: string; role: string; area: string; created_at: string }>;
  delivery_partners: Array<{
    id: string;
    full_name: string;
    vehicle_type: string;
    is_available: boolean;
    verification_status: string;
    plate_number: string | null;
  }>;
};

function localDateInput(daysAgo = 0) {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function csvCell(value: unknown) {
  const text = String(value ?? '');
  const safeText = typeof value === 'string' && /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

function downloadCsv(filename: string, rows: unknown[][]) {
  const content = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    overview: <><rect x="3" y="3" width="8" height="8" rx="1.5" /><rect x="13" y="3" width="8" height="5" rx="1.5" /><rect x="13" y="10" width="8" height="11" rx="1.5" /><rect x="3" y="13" width="8" height="8" rx="1.5" /></>,
    orders: <><path d="M8 3h8l4 4v14H4V3z" /><path d="M8 3v5h5M8 12h8M8 16h8" /></>,
    stores: <><path d="M3 10h18l-1.5-6h-15z" /><path d="M5 10v10h14V10M9 20v-6h6v6M3 10c0 2 3 2 3 0 0 2 3 2 3 0 0 2 3 2 3 0 0 2 3 2 3 0 0 2 3 2 3 0" /></>,
    products: <><path d="m12 3 9 5v8l-9 5-9-5V8z" /><path d="m3.5 8.5 8.5 5 8.5-5M12 13.5V21M7.5 5.5l9 5" /></>,
    people: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5.5a3.5 3.5 0 0 1 0 6.8M18 14a5.5 5.5 0 0 1 3.5 5.2" /></>,
    support: <><path d="M4 13v-2a8 8 0 0 1 16 0v2" /><path d="M4 13H3v4h4v-5H4zM20 13h1v4h-4v-5h3zM17 20c-1 1-2.5 1-5 1" /></>,
    reports: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
    activity: <><path d="M3 12h4l3-8 4 16 3-8h4" /></>,
    payouts: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h4" /><circle cx="16.5" cy="14.5" r="1.5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    'arrow-right': <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.5 9a7 7 0 0 1 11.6-2.6L20 12M4 12l2.9 5.6A7 7 0 0 0 18.5 15" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></>,
    external: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6" /></>,
  };
  return <svg className="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function messageOf(error: unknown) {
  return formatErrorForUser(error, 'Something went wrong. Please try again.', 'admin', 'Admin dashboard', sendAdminErrorReport);
}

function supportEmailMessageOf(error: unknown) {
  if (error instanceof SupportEmailRequestError) {
    return error.errorId ? `${error.message} (Error ID: ${error.errorId})` : error.message;
  }
  return messageOf(error);
}

async function sendAdminErrorReport(report: ClientErrorReport) {
  const { error } = await supabase.functions.invoke('log-client-error', { body: report });
  if (error) throw error;
}

function money(amount: number) {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2 }).format(amount);
}

function Status({ value }: { value: string }) {
  const normalized = value.toLowerCase();
  const tone = ['verified', 'completed', 'available', 'listed', 'ready', 'confirmed', 'paid', 'remittance confirmed', 'payment verified'].includes(normalized)
    ? 'green'
    : ['pending', 'pending review', 'pending manual', 'in review', 'preparing', 'accepted', 'waiting for remittance', 'waiting for buyer confirmation'].includes(normalized)
      ? 'amber'
      : 'gray';
  return <span className={`status status-${tone}`}>{value.replaceAll('_', ' ')}</span>;
}

function RoleBadge({ role }: { role: string }) {
  const label = role === 'delivery' ? 'Rider' : role === 'admin' ? 'Admin' : role === 'seller' ? 'Seller' : 'Buyer';
  return <span className={`role-badge role-badge-${role}`}>{label}</span>;
}

export default function AdminApp() {
  const [session, setSession] = useState<Session | null>(null);
  const authorizedUserId = useRef<string | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [checkingRole, setCheckingRole] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [search, setSearch] = useState('');
  const [reportFrom, setReportFrom] = useState(() => localDateInput(29));
  const [reportTo, setReportTo] = useState(() => localDateInput());
  const [peopleRoleFilter, setPeopleRoleFilter] = useState<PeopleRoleFilter>('all');
  const [riderFilter, setRiderFilter] = useState<RiderFilter>('all');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [storeRequests, setStoreRequests] = useState<StoreRequest[]>([]);
  const [storeSubaccounts, setStoreSubaccounts] = useState<Record<string, string>>({});
  const [storeSubaccountDrafts, setStoreSubaccountDrafts] = useState<Record<string, string>>({});
  const [riderRequests, setRiderRequests] = useState<RiderRequest[]>([]);
  const [finance, setFinance] = useState<FinanceData>({ collection_account: null, payouts: [], remittances: [] });
  const [sellerSettlementQueue, setSellerSettlementQueue] = useState<MonnifySellerSettlementQueueItem[]>([]);
  const [sellerSettlementReferences, setSellerSettlementReferences] = useState<Record<string, string>>({});
  const [sellerSettlementNotice, setSellerSettlementNotice] = useState('');
  const [supportIssues, setSupportIssues] = useState<SupportIssue[]>([]);
  const [supportEmails, setSupportEmails] = useState<SupportEmailSummary[]>([]);
  const [selectedSupportEmailUid, setSelectedSupportEmailUid] = useState<number | null>(null);
  const [selectedSupportEmail, setSelectedSupportEmail] = useState<SupportEmailDetail | null>(null);
  const [supportEmailReply, setSupportEmailReply] = useState('');
  const [supportEmailLoading, setSupportEmailLoading] = useState(false);
  const [supportEmailReading, setSupportEmailReading] = useState(false);
  const [supportEmailSending, setSupportEmailSending] = useState(false);
  const [supportEmailError, setSupportEmailError] = useState('');
  const [supportEmailNotice, setSupportEmailNotice] = useState('');
  const [supportChats, setSupportChats] = useState<SupportChatConversation[]>([]);
  const [selectedSupportChatId, setSelectedSupportChatId] = useState<string | null>(null);
  const [supportChatMessages, setSupportChatMessages] = useState<SupportChatMessage[]>([]);
  const [supportChatDraft, setSupportChatDraft] = useState('');
  const [supportChatLoading, setSupportChatLoading] = useState(false);
  const [supportChatSending, setSupportChatSending] = useState(false);
  const [supportChatBusyId, setSupportChatBusyId] = useState('');
  const [supportChatError, setSupportChatError] = useState('');
  const [supportChatNotice, setSupportChatNotice] = useState('');
  const [cancellationRequests, setCancellationRequests] = useState<CancellationRequest[]>([]);
  const [refundRequests, setRefundRequests] = useState<RefundRequest[]>([]);
  const [revenueReport, setRevenueReport] = useState<RevenueReport | null>(null);
  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>([]);
  const [supportIssueNotes, setSupportIssueNotes] = useState<Record<string, string>>({});
  const [supportNotice, setSupportNotice] = useState('');
  const [cancellationNotes, setCancellationNotes] = useState<Record<string, string>>({});
  const [refundDrafts, setRefundDrafts] = useState<Record<string, { status: string; reference: string; note: string }>>({});
  const [transferReferences, setTransferReferences] = useState<Record<string, string>>({});
  const [collectionBankName, setCollectionBankName] = useState('');
  const [collectionAccountName, setCollectionAccountName] = useState('');
  const [collectionAccountNumber, setCollectionAccountNumber] = useState('');
  const [collectionAccountNotice, setCollectionAccountNotice] = useState('');
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<StaffRole>('customer_service');
  const [staffNotice, setStaffNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const supportEmailReadVersion = useRef(0);

  const tabs = useMemo(() => adminRole ? getAdminTabs(adminRole) : [], [adminRole]);

  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((item) => item.id === tab)) setTab(tabs[0].id);
  }, [tab, tabs]);

  const authorize = useCallback(async (nextSession: Session | null) => {
    const nextUserId = nextSession?.user.id || null;
    if (nextUserId !== authorizedUserId.current) {
      authorizedUserId.current = nextUserId;
      setTab('overview');
      setSearch('');
      setSnapshot(null);
      setStoreRequests([]);
      setStoreSubaccounts({});
      setStoreSubaccountDrafts({});
      setRiderRequests([]);
      setFinance({ collection_account: null, payouts: [], remittances: [] });
      setSellerSettlementQueue([]);
      setSellerSettlementReferences({});
      setSellerSettlementNotice('');
      setSupportIssues([]);
      setSupportEmails([]);
      setSelectedSupportEmailUid(null);
      setSelectedSupportEmail(null);
      setSupportEmailReply('');
      setSupportEmailLoading(false);
      setSupportEmailReading(false);
      setSupportEmailSending(false);
      setSupportEmailError('');
      setSupportEmailNotice('');
      supportEmailReadVersion.current += 1;
      setCancellationRequests([]);
      setRefundRequests([]);
      setRevenueReport(null);
      setActivityLog([]);
      setStaffMembers([]);
      setSupportIssueNotes({});
      setSupportNotice('');
      setCancellationNotes({});
      setRefundDrafts({});
      setTransferReferences({});
      setCollectionBankName('');
      setCollectionAccountName('');
      setCollectionAccountNumber('');
      setCollectionAccountNotice('');
      setStaffEmail('');
      setStaffNotice('');
      setBusyId('');
      setLoading(false);
      setError('');
    }
    setSession(nextSession);
    setAuthorized(false);
    setAdminRole(null);
    if (!nextSession) {
      setCheckingRole(false);
      return;
    }

    setCheckingRole(true);
    const { data, error: roleError } = await supabase.rpc('get_admin_staff_role');
    if (roleError || !isAdminRole(data)) {
      const accessError = roleError ? messageOf(roleError) : 'This account does not have administrator access.';
      await supabase.auth.signOut();
      setSession(null);
      setAdminRole(null);
      setError(accessError);
      setCheckingRole(false);
      return;
    }

    setAdminRole(data);
    setError('');
    setAuthorized(true);
    setCheckingRole(false);
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) throw sessionError;
      if (active) void authorize(data.session);
    }).catch((sessionError: unknown) => {
      if (active) {
        setError(messageOf(sessionError));
        setCheckingRole(false);
      }
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) void authorize(nextSession);
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [authorize]);

  const loadDashboard = useCallback(async () => {
    if (!authorized || !adminRole) return;
    setLoading(true);
    setError('');
    try {
      const isSuperAdmin = adminRole === 'super_admin';
      const canManageAccounts = isSuperAdmin || adminRole === 'account_manager';
      const canHandleSupport = isSuperAdmin || adminRole === 'customer_service';
      const canHandleFinance = isSuperAdmin || adminRole === 'finance';
      const [
        { data: snapshotData, error: snapshotError },
        { data: storeData, error: storeError },
        { data: storeSubaccountData, error: storeSubaccountError },
        { data: riderData, error: riderError },
        { data: financeData, error: financeError },
        { data: sellerSettlementData, error: sellerSettlementError },
        { data: riderTransferData, error: riderTransferError },
        { data: issueData, error: issueError },
        { data: cancellationData, error: cancellationError },
        { data: refundData, error: refundError },
        { data: revenueData, error: revenueError },
        { data: activityData, error: activityError },
        { data: staffData, error: staffError },
      ] = await Promise.all([
        isSuperAdmin
          ? supabase.rpc('get_admin_dashboard_snapshot')
          : adminRole === 'account_manager'
            ? supabase.rpc('get_admin_accounts_snapshot')
            : Promise.resolve({ data: null, error: null }),
        canManageAccounts ? supabase.rpc('get_store_verification_queue') : Promise.resolve({ data: null, error: null }),
        isSuperAdmin
          ? supabase.from('store_monnify_subaccounts').select('store_id, sub_account_code')
          : Promise.resolve({ data: null, error: null }),
        canManageAccounts ? supabase.rpc('get_rider_verification_queue') : Promise.resolve({ data: null, error: null }),
        canHandleFinance ? supabase.rpc('get_admin_finance_dashboard') : Promise.resolve({ data: null, error: null }),
        canHandleFinance ? supabase.rpc('get_admin_monnify_seller_settlement_queue') : Promise.resolve({ data: null, error: null }),
        canHandleFinance ? supabase.rpc('get_admin_monnify_rider_transfers') : Promise.resolve({ data: null, error: null }),
        canHandleSupport ? supabase.from('order_issues')
          .select('id, order_id, buyer_id, issue_type, description, status, admin_note, created_at')
          .order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: null, error: null }),
        canHandleSupport ? supabase.from('order_cancellation_requests')
          .select('id, order_id, buyer_id, reason, status, admin_note, created_at')
          .order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: null, error: null }),
        canHandleFinance ? supabase.from('order_refunds')
          .select('id, order_id, buyer_id, amount, status, provider_reference, admin_note, created_at')
          .order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: null, error: null }),
        canHandleFinance
          ? supabase.rpc('get_admin_revenue_report', { p_from: reportFrom, p_to: reportTo })
          : Promise.resolve({ data: null, error: null }),
        isSuperAdmin ? supabase.rpc('get_admin_activity_log', { p_limit: 100 }) : Promise.resolve({ data: null, error: null }),
        isSuperAdmin ? supabase.rpc('get_admin_staff_directory') : Promise.resolve({ data: null, error: null }),
      ]);
      if (snapshotError) throw snapshotError;
      if (storeError) throw storeError;
      if (storeSubaccountError) throw storeSubaccountError;
      if (riderError) throw riderError;
      if (financeError) throw financeError;
      if (sellerSettlementError) throw sellerSettlementError;
      if (riderTransferError) throw riderTransferError;
      if (issueError) throw issueError;
      if (cancellationError) throw cancellationError;
      if (refundError) throw refundError;
      if (revenueError) throw revenueError;
      if (activityError) throw activityError;
      if (staffError) throw staffError;
      if ((isSuperAdmin || adminRole === 'account_manager') && (!snapshotData || typeof snapshotData !== 'object')) {
        throw new Error('Admin dashboard returned an invalid response.');
      }
      if (canHandleFinance && (!financeData || typeof financeData !== 'object')) {
        throw new Error('Admin finance dashboard returned an invalid response.');
      }
      if (canHandleFinance && (!revenueData || typeof revenueData !== 'object' || Array.isArray(revenueData))) {
        throw new Error('Revenue report returned an invalid response.');
      }

      const relatedBuyerIds = [...new Set([
        ...((issueData || []) as SupportIssue[]).map((row) => row.buyer_id),
        ...((cancellationData || []) as CancellationRequest[]).map((row) => row.buyer_id),
        ...((refundData || []) as RefundRequest[]).map((row) => row.buyer_id),
      ])];
      const { data: buyerProfiles, error: buyerProfilesError } = relatedBuyerIds.length
        ? await supabase.rpc('get_admin_support_buyer_names', { p_buyer_ids: relatedBuyerIds })
        : { data: [], error: null };
      if (buyerProfilesError) throw buyerProfilesError;
      const buyerNames = new Map(((buyerProfiles || []) as Array<{ id: string; full_name: string | null }>)
        .map((profile) => [profile.id, profile.full_name || '']));
      const signedUrl = async (path: string | null) => {
        if (!path) return undefined;
        const { data, error: urlError } = await supabase.storage
          .from('verification-documents')
          .createSignedUrl(path, 600);
        if (urlError) throw urlError;
        return data.signedUrl;
      };
      const [signedStores, signedRiders] = await Promise.all([
        Promise.all(((storeData || []) as StoreRequest[]).map(async (request) => ({
          ...request,
          storefront_photo_url: await signedUrl(request.storefront_photo_path),
          seller_id_url: await signedUrl(request.seller_id_path),
        }))),
        Promise.all(((riderData || []) as RiderRequest[]).map(async (request) => ({
          ...request,
          plate_photo_url: await signedUrl(request.plate_photo_path),
          roadworthiness_photo_url: await signedUrl(request.roadworthiness_photo_path),
          driver_license_photo_url: await signedUrl(request.driver_license_photo_path),
        }))),
      ]);
      setSnapshot(snapshotData ? snapshotData as Snapshot : null);
      setStoreRequests(signedStores);
      const storeCodes = Object.fromEntries(((storeSubaccountData || []) as StoreMonnifySubaccount[])
        .map((row) => [row.store_id, row.sub_account_code]));
      setStoreSubaccounts(storeCodes);
      setStoreSubaccountDrafts(storeCodes);
      setRiderRequests(signedRiders);
      const riderTransfersByPayout = new Map(((riderTransferData || []) as Array<{
        payout_id: string;
        transfer_status: string;
        transfer_reference: string | null;
        transfer_error: string | null;
      }>).map((transfer) => [transfer.payout_id, transfer]));
      const financeSnapshot = (financeData || { collection_account: null, payouts: [], remittances: [] }) as FinanceData;
      setFinance({
        ...financeSnapshot,
        payouts: financeSnapshot.payouts.map((payout) => {
          const transfer = riderTransfersByPayout.get(payout.id);
          return transfer && payout.payout_type === 'rider'
            ? {
              ...payout,
              monnify_transfer_status: transfer.transfer_status,
              monnify_transfer_reference: transfer.transfer_reference,
              monnify_transfer_error: transfer.transfer_error,
            }
            : payout;
        }),
      });
      setSellerSettlementQueue(((sellerSettlementData || []) as MonnifySellerSettlementQueueItem[]).map((item) => ({
        ...item,
        amount: Number(item.amount),
      })));
      setSupportIssues(((issueData || []) as SupportIssue[]).map((row) => ({ ...row, buyer_name: buyerNames.get(row.buyer_id) || '' })));
      setCancellationRequests(((cancellationData || []) as CancellationRequest[]).map((row) => ({ ...row, buyer_name: buyerNames.get(row.buyer_id) || '' })));
      setRefundRequests(((refundData || []) as RefundRequest[]).map((row) => ({ ...row, buyer_name: buyerNames.get(row.buyer_id) || '' })));
      setRevenueReport(revenueData ? revenueData as RevenueReport : null);
      setActivityLog((activityData || []) as ActivityLogEntry[]);
      setStaffMembers((staffData || []) as StaffMember[]);
      const collectionAccount = (financeData as FinanceData | null)?.collection_account;
      setCollectionBankName(collectionAccount?.bank_name || '');
      setCollectionAccountName(collectionAccount?.account_name || '');
      setCollectionAccountNumber(collectionAccount?.account_number || '');
    } catch (loadError: unknown) {
      setError(messageOf(loadError));
    } finally {
      setLoading(false);
    }
  }, [adminRole, authorized, reportFrom, reportTo]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const canReadSupportMailbox = adminRole === 'super_admin' || adminRole === 'customer_service';
  const loadSupportChats = useCallback(async () => {
    if (!authorized || !canReadSupportMailbox) return;
    setSupportChatLoading(true);
    setSupportChatError('');
    try {
      const { data, error: loadError } = await supabase
        .from('support_chat_conversations')
        .select('id, customer_id, assigned_staff_id, status, last_message_at, updated_at')
        .eq('status', 'open')
        .order('last_message_at', { ascending: false })
        .limit(100);
      if (loadError) throw loadError;
      setSupportChats((data || []) as SupportChatConversation[]);
    } catch (loadError: unknown) {
      setSupportChatError(messageOf(loadError));
    } finally {
      setSupportChatLoading(false);
    }
  }, [authorized, canReadSupportMailbox]);

  useEffect(() => {
    if (tab !== 'support' || !canReadSupportMailbox) return;
    void loadSupportChats();
    const channel = supabase.channel('admin-support-chat-queue')
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'support_chat_conversations',
      }, () => {
        void loadSupportChats();
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR') {
          setSupportChatError('Live chat updates are temporarily unavailable. Refresh the queue to try again.');
        }
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [canReadSupportMailbox, loadSupportChats, tab]);

  useEffect(() => {
    if (!authorized || !canReadSupportMailbox || !selectedSupportChatId) {
      setSupportChatMessages([]);
      return;
    }
    let active = true;
    const loadMessages = async () => {
      setSupportChatError('');
      const { data, error: loadError } = await supabase
        .from('support_chat_messages')
        .select('id, conversation_id, sender_id, sender_type, body, created_at')
        .eq('conversation_id', selectedSupportChatId)
        .order('created_at', { ascending: true })
        .limit(200);
      if (loadError) throw loadError;
      if (active) {
        setSupportChatMessages((current) => {
          const messagesById = new Map(
            ((data || []) as SupportChatMessage[]).map((message) => [message.id, message]),
          );
          current.filter((message) => message.conversation_id === selectedSupportChatId)
            .forEach((message) => messagesById.set(message.id, message));
          return [...messagesById.values()].sort((first, second) =>
            first.created_at.localeCompare(second.created_at),
          );
        });
      }
    };
    void loadMessages().catch((loadError: unknown) => {
      if (active) setSupportChatError(messageOf(loadError));
    });

    const channel = supabase.channel(`admin-support-chat-${selectedSupportChatId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'support_chat_messages',
        filter: `conversation_id=eq.${selectedSupportChatId}`,
      }, (payload) => {
        if (!active) return;
        const newMessage = payload.new as SupportChatMessage;
        setSupportChatMessages((current) => current.some((message) => message.id === newMessage.id)
          ? current
          : [...current, newMessage]);
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' && active) {
          setSupportChatError('Live updates are temporarily unavailable. Reopen this chat to refresh.');
        }
      });
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [authorized, canReadSupportMailbox, selectedSupportChatId]);

  const loadSupportMailbox = useCallback(async () => {
    if (!authorized || !canReadSupportMailbox) return;
    setSupportEmailLoading(true);
    setSupportEmailError('');
    try {
      const messages = await listSupportEmails();
      setSupportEmails(messages);
    } catch (loadError: unknown) {
      setSupportEmailError(supportEmailMessageOf(loadError));
    } finally {
      setSupportEmailLoading(false);
    }
  }, [authorized, canReadSupportMailbox]);

  useEffect(() => {
    if (tab === 'support' && canReadSupportMailbox) void loadSupportMailbox();
  }, [canReadSupportMailbox, loadSupportMailbox, tab]);

  const openSupportEmail = async (message: SupportEmailSummary) => {
    const requestVersion = supportEmailReadVersion.current + 1;
    supportEmailReadVersion.current = requestVersion;
    setSelectedSupportEmailUid(message.uid);
    setSelectedSupportEmail(null);
    setSupportEmailReply('');
    setSupportEmailError('');
    setSupportEmailReading(true);
    try {
      const detail = await readSupportEmail(message.uid);
      if (supportEmailReadVersion.current !== requestVersion) return;
      setSelectedSupportEmail(detail);
      setSupportEmails((current) => current.map((item) => item.uid === detail.uid ? { ...item, unread: false } : item));
    } catch (readError: unknown) {
      if (supportEmailReadVersion.current === requestVersion) setSupportEmailError(supportEmailMessageOf(readError));
    } finally {
      if (supportEmailReadVersion.current === requestVersion) setSupportEmailReading(false);
    }
  };

  const sendSupportEmailReply = async () => {
    if (!selectedSupportEmail || !supportEmailReply.trim()) return;
    setSupportEmailSending(true);
    setSupportEmailError('');
    setSupportEmailNotice('');
    try {
      await replyToSupportEmail(selectedSupportEmail.uid, supportEmailReply);
      setSupportEmailReply('');
      setSupportEmailNotice('Reply sent from support@getbuy.com.ng.');
    } catch (replyError: unknown) {
      setSupportEmailError(supportEmailMessageOf(replyError));
    } finally {
      setSupportEmailSending(false);
    }
  };

  const claimSupportChat = async (conversationId: string) => {
    setSupportChatBusyId(conversationId);
    setSupportChatError('');
    setSupportChatNotice('');
    try {
      const { error: claimError } = await supabase.rpc('claim_support_chat', {
        p_conversation_id: conversationId,
      });
      if (claimError) throw claimError;
      setSupportChatNotice('Chat assigned to you.');
      await loadSupportChats();
    } catch (claimError: unknown) {
      setSupportChatError(messageOf(claimError));
    } finally {
      setSupportChatBusyId('');
    }
  };

  const sendSupportChatReply = async () => {
    const conversation = supportChats.find((chat) => chat.id === selectedSupportChatId);
    if (!conversation || !supportChatDraft.trim() || !session) return;
    setSupportChatSending(true);
    setSupportChatError('');
    setSupportChatNotice('');
    const body = supportChatDraft.trim();
    try {
      const { data, error: sendError } = await supabase.rpc('send_support_chat_message', {
        p_conversation_id: conversation.id,
        p_message: body,
      });
      if (sendError) throw sendError;
      if (typeof data !== 'string' || !data) throw new Error('The reply could not be confirmed as sent.');
      setSupportChatMessages((current) => [...current, {
        id: data,
        conversation_id: conversation.id,
        sender_id: session.user.id,
        sender_type: 'staff',
        body,
        created_at: new Date().toISOString(),
      }]);
      setSupportChatDraft('');
      await loadSupportChats();
    } catch (sendError: unknown) {
      setSupportChatError(messageOf(sendError));
    } finally {
      setSupportChatSending(false);
    }
  };

  const closeSupportChat = async (conversationId: string) => {
    setSupportChatBusyId(conversationId);
    setSupportChatError('');
    setSupportChatNotice('');
    try {
      const { error: closeError } = await supabase.rpc('close_support_chat', {
        p_conversation_id: conversationId,
      });
      if (closeError) throw closeError;
      setSupportChatNotice('Chat closed.');
      await loadSupportChats();
    } catch (closeError: unknown) {
      setSupportChatError(messageOf(closeError));
    } finally {
      setSupportChatBusyId('');
    }
  };

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (!supabaseConfigured) {
      setError('Configure EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in the root .env.local file first.');
      return;
    }
    const normalizedEmail = email.trim();
    if (!isValidEmailAddress(normalizedEmail)) {
      setError(INVALID_EMAIL_ADDRESS_MESSAGE);
      return;
    }
    setSigningIn(true);
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('account-login', {
        body: { email: normalizedEmail, password },
      });
      if (invokeError) {
        const context = typeof invokeError === 'object' && invokeError !== null && 'context' in invokeError
          ? invokeError.context
          : null;
        if (context instanceof Response) {
          const responseBody: unknown = await context.clone().json().catch(() => null);
          if (typeof responseBody === 'object' && responseBody !== null) {
            const details = responseBody as { error?: unknown; error_id?: unknown; code?: unknown };
            const message = typeof details.error === 'string' ? details.error : 'Unable to sign in.';
            const loginError = typeof details.error_id === 'string'
              ? createServerReportedError(details.error_id, message)
              : new Error(message);
            if (typeof details.code === 'string') Object.assign(loginError, { code: details.code });
            throw loginError;
          }
        }
        throw invokeError;
      }
      const loginResult = data as {
        session?: { access_token?: unknown; refresh_token?: unknown };
      } | null;
      if (typeof loginResult?.session?.access_token !== 'string'
        || typeof loginResult.session.refresh_token !== 'string') {
        throw new Error('The sign-in service did not return a valid session.');
      }
      const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
        access_token: loginResult.session.access_token,
        refresh_token: loginResult.session.refresh_token,
      });
      if (sessionError) throw sessionError;
      await authorize(sessionData.session);
    } catch (signInError: unknown) {
      const code = typeof signInError === 'object' && signInError !== null && 'code' in signInError
        ? signInError.code
        : null;
      setError(getLoginErrorMessage(code) || formatErrorForUser(
        signInError,
        'We could not sign you in right now. Please try again.',
        'admin',
        'admin sign in',
        sendAdminErrorReport,
      ));
    } finally {
      setSigningIn(false);
    }
  };

  const manageStaff = async (body: { action: 'invite' | 'set_role' | 'revoke'; email?: string; role?: StaffRole; user_id?: string }) => {
    setError('');
    setStaffNotice('');
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('admin-manage-staff', { body });
      if (invokeError) {
        const context = typeof invokeError === 'object' && invokeError !== null && 'context' in invokeError
          ? invokeError.context
          : null;
        if (context instanceof Response) {
          const responseBody: unknown = await context.clone().json().catch(() => null);
          if (typeof responseBody === 'object' && responseBody !== null) {
            const details = responseBody as { error?: unknown; error_id?: unknown };
            const message = typeof details.error === 'string' ? details.error : 'Unable to update staff access.';
            setError(typeof details.error_id === 'string' ? `${message} (Error ID: ${details.error_id})` : message);
            return;
          }
        }
        setError(messageOf(invokeError));
        return;
      }

      const notice = typeof data?.message === 'string' ? data.message : 'Staff access updated.';
      setStaffNotice(typeof data?.warning === 'string' ? `${notice} ${data.warning}` : notice);
      setStaffEmail('');
      await loadDashboard();
    } catch (manageError: unknown) {
      setError(messageOf(manageError));
    }
  };

  const updateStaffRole = (member: StaffMember, nextRole: StaffRole) => {
    setBusyId(member.user_id);
    void manageStaff({ action: 'set_role', user_id: member.user_id, role: nextRole }).finally(() => setBusyId(''));
  };

  const revokeStaffAccess = (member: StaffMember) => {
    if (!window.confirm(`Revoke ${ADMIN_ROLE_LABELS[member.role]} access for ${member.email}?`)) return;
    setBusyId(member.user_id);
    void manageStaff({ action: 'revoke', user_id: member.user_id }).finally(() => setBusyId(''));
  };

  const review = async (id: string, kind: 'store' | 'rider', approved: boolean) => {
    setBusyId(id);
    setError('');
    try {
      const result = kind === 'store'
        ? await supabase.rpc('review_store_verification', { p_store_id: id, p_approved: approved })
        : await supabase.rpc('review_rider_verification', { p_verification_id: id, p_approved: approved });
      if (result.error) throw result.error;
      await loadDashboard();
    } catch (reviewError: unknown) {
      setError(messageOf(reviewError));
    } finally {
      setBusyId('');
    }
  };

  const moderateProduct = async (product: Snapshot['products'][number]) => {
    setBusyId(product.id);
    setError('');
    try {
      const { error: updateError } = await supabase.rpc('admin_set_product_availability', {
        p_product_id: product.id,
        p_is_available: !product.is_available,
      });
      if (updateError) throw updateError;
      await loadDashboard();
    } catch (updateError: unknown) {
      setError(messageOf(updateError));
    } finally {
      setBusyId('');
    }
  };

  const reviewRemittance = async (id: string, approved: boolean) => {
    setBusyId(id);
    setError('');
    try {
      const { error: reviewError } = await supabase.rpc('admin_review_cod_remittance', {
        p_remittance_id: id,
        p_approved: approved,
      });
      if (reviewError) throw reviewError;
      await loadDashboard();
    } catch (reviewError: unknown) {
      setError(messageOf(reviewError));
    } finally {
      setBusyId('');
    }
  };

  const saveStoreMonnifySubaccount = async (storeId: string) => {
    setBusyId(`monnify-${storeId}`);
    setError('');
    try {
      const { error: saveError } = await supabase.rpc('admin_set_store_monnify_subaccount', {
        p_store_id: storeId,
        p_sub_account_code: storeSubaccountDrafts[storeId] || '',
      });
      if (saveError) throw saveError;
      const code = storeSubaccountDrafts[storeId]?.trim() || '';
      setStoreSubaccounts((current) => ({ ...current, [storeId]: code }));
      setStoreSubaccountDrafts((current) => ({ ...current, [storeId]: code }));
    } catch (saveError: unknown) {
      setError(messageOf(saveError));
    } finally {
      setBusyId('');
    }
  };

  const payPayout = async (id: string) => {
    setBusyId(id);
    setError('');
    try {
      const { error: payoutError } = await supabase.rpc('admin_mark_payout_paid', {
        p_payout_id: id,
        p_transfer_reference: transferReferences[id] || '',
      });
      if (payoutError) throw payoutError;
      await loadDashboard();
    } catch (payoutError: unknown) {
      setError(messageOf(payoutError));
    } finally {
      setBusyId('');
    }
  };

  const confirmSellerSettlement = async (splitId: string) => {
    const settlementReference = (sellerSettlementReferences[splitId] || '').trim();
    if (!settlementReference) {
      setError('Enter the Monnify settlement or statement reference used to verify this settlement.');
      return;
    }
    if (!window.confirm('Confirm only after verifying the seller settlement in Monnify. This records the confirmation and does not send money.')) return;

    setBusyId(splitId);
    setError('');
    setSellerSettlementNotice('');
    try {
      const { error: settlementError } = await supabase.rpc('admin_confirm_monnify_seller_settlement', {
        p_split_id: splitId,
        p_settlement_reference: settlementReference,
      });
      if (settlementError) throw settlementError;
      setSellerSettlementReferences((current) => {
        const next = { ...current };
        delete next[splitId];
        return next;
      });
      setSellerSettlementNotice('Seller settlement confirmation recorded. No transfer was initiated.');
      await loadDashboard();
    } catch (settlementError: unknown) {
      setError(messageOf(settlementError));
    } finally {
      setBusyId('');
    }
  };

  const saveCollectionAccount = async () => {
    setError('');
    setCollectionAccountNotice('');
    setBusyId('collection-account');
    try {
      const { error: saveError } = await supabase.rpc('admin_save_cod_collection_account', {
        p_bank_name: collectionBankName,
        p_account_name: collectionAccountName,
        p_account_number: collectionAccountNumber,
      });
      if (saveError) throw saveError;
      const { data, error: loadError } = await supabase.rpc('get_admin_finance_dashboard');
      if (loadError) throw loadError;
      if (!data || typeof data !== 'object') throw new Error('Collection account was saved, but the finance dashboard returned invalid data. Refresh to confirm the saved values.');
      const financeData = data as FinanceData;
      setFinance(financeData);
      setCollectionBankName(financeData.collection_account?.bank_name || '');
      setCollectionAccountName(financeData.collection_account?.account_name || '');
      setCollectionAccountNumber(financeData.collection_account?.account_number || '');
      setCollectionAccountNotice('GetBuy collection account saved and loaded successfully.');
    } catch (saveError: unknown) {
      const code = saveError && typeof saveError === 'object' && 'code' in saveError
        ? String(saveError.code)
        : '';
      setError(formatErrorForUser(
        saveError,
        code === 'PGRST202' || code === '42883'
          ? 'Finance settings are temporarily unavailable. Please contact support.'
          : 'Unable to save finance settings. Please try again.',
        'admin',
        'save finance settings',
        sendAdminErrorReport,
      ));
    } finally {
      setBusyId('');
    }
  };

  const updateSupportIssue = async (issue: SupportIssue, status: 'open' | 'in_review' | 'resolved') => {
    const adminNote = supportIssueNotes[issue.id] ?? issue.admin_note;
    setBusyId(issue.id);
    setError('');
    setSupportNotice('');
    try {
      const { error: updateError } = await supabase.rpc('update_order_issue', {
        p_issue_id: issue.id,
        p_status: status,
        p_admin_note: adminNote,
      });
      if (updateError) throw updateError;
      setSupportIssues((current) => current.map((entry) => entry.id === issue.id
        ? { ...entry, status, admin_note: adminNote }
        : entry));
      setSupportIssueNotes((current) => {
        const next = { ...current };
        delete next[issue.id];
        return next;
      });
      setSupportNotice('Buyer issue report saved. The buyer will see this update in their order details.');
      void loadDashboard();
    } catch (updateError: unknown) {
      setError(messageOf(updateError));
    } finally {
      setBusyId('');
    }
  };

  const reviewCancellation = async (request: CancellationRequest, approve: boolean) => {
    setBusyId(request.id);
    setError('');
    try {
      const { error: reviewError } = await supabase.rpc('admin_review_order_cancellation', {
        p_request_id: request.id,
        p_approve: approve,
        p_admin_note: cancellationNotes[request.id] ?? request.admin_note,
      });
      if (reviewError) throw reviewError;
      await loadDashboard();
    } catch (reviewError: unknown) {
      setError(messageOf(reviewError));
    } finally {
      setBusyId('');
    }
  };

  const updateRefund = async (refund: RefundRequest) => {
    const draft = refundDrafts[refund.id] || {
      status: refund.status === 'pending_manual' ? 'processing' : refund.status,
      reference: refund.provider_reference || '',
      note: refund.admin_note || '',
    };
    setBusyId(refund.id);
    setError('');
    try {
      const { error: updateError } = await supabase.rpc('admin_update_order_refund', {
        p_refund_id: refund.id,
        p_status: draft.status,
        p_provider_reference: draft.reference,
        p_admin_note: draft.note,
      });
      if (updateError) throw updateError;
      await loadDashboard();
    } catch (updateError: unknown) {
      setError(messageOf(updateError));
    } finally {
      setBusyId('');
    }
  };

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return {
      orders: (snapshot?.orders || []).filter((row) => `${row.id} ${row.status} ${row.buyer_name} ${row.delivery_address}`.toLowerCase().includes(query)),
      stores: (snapshot?.stores || []).filter((row) => `${row.name} ${row.category} ${row.market_area} ${row.owner_name} ${row.verification_status}`.toLowerCase().includes(query)),
      products: (snapshot?.products || []).filter((row) => `${row.name} ${row.category} ${row.store_name}`.toLowerCase().includes(query)),
      users: (snapshot?.users || []).filter((row) => `${row.full_name} ${row.role} ${row.area}`.toLowerCase().includes(query)),
      payouts: finance.payouts.filter((row) => `${row.order_id} ${row.beneficiary_name} ${row.beneficiary_email} ${row.payout_type}`.toLowerCase().includes(query)),
      sellerSettlements: sellerSettlementQueue.filter((row) => `${row.order_id} ${row.seller_name} ${row.seller_email} ${row.store_name} ${row.payment_reference || ''}`.toLowerCase().includes(query)),
      supportIssues: supportIssues.filter((row) => `${row.order_id} ${row.buyer_id} ${row.buyer_name || ''} ${row.issue_type} ${row.description} ${row.status}`.toLowerCase().includes(query)),
      cancellations: cancellationRequests.filter((row) => `${row.order_id} ${row.buyer_id} ${row.buyer_name || ''} ${row.reason} ${row.status}`.toLowerCase().includes(query)),
      refunds: refundRequests.filter((row) => `${row.order_id} ${row.buyer_id} ${row.buyer_name || ''} ${row.status} ${row.provider_reference || ''}`.toLowerCase().includes(query)),
      transactions: (revenueReport?.transactions || []).filter((row) => `${row.order_id} ${row.type} ${row.status} ${row.description}`.toLowerCase().includes(query)),
    };
  }, [cancellationRequests, finance.payouts, refundRequests, revenueReport, search, sellerSettlementQueue, snapshot, supportIssues]);
  const peopleCounts = useMemo(() => {
    const users = snapshot?.users || [];
    return {
      all: users.length,
      buyer: users.filter((user) => user.role === 'buyer').length,
      seller: users.filter((user) => user.role === 'seller').length,
      delivery: users.filter((user) => user.role === 'delivery').length,
    };
  }, [snapshot]);
  const filteredPeople = useMemo(
    () => filtered.users.filter((user) => peopleRoleFilter === 'all' || user.role === peopleRoleFilter),
    [filtered.users, peopleRoleFilter],
  );
  const filteredRiders = useMemo(() => {
    const riders = snapshot?.delivery_partners || [];
    const query = search.trim().toLowerCase();
    return riders.filter((rider) => {
      const matchesSearch = `${rider.full_name} ${rider.vehicle_type} ${rider.plate_number || ''} ${rider.verification_status}`.toLowerCase().includes(query);
      const matchesFilter = riderFilter === 'all'
        || (riderFilter === 'available' && rider.is_available)
        || (riderFilter === 'offline' && !rider.is_available)
        || (riderFilter === 'verified' && rider.verification_status === 'verified')
        || (riderFilter === 'needs-review' && ['pending', 'unverified', 'rejected'].includes(rider.verification_status));
      return matchesSearch && matchesFilter;
    });
  }, [riderFilter, search, snapshot]);
  const downloadRevenueCsv = () => {
    if (!revenueReport) return;
    const { summary } = revenueReport;
    downloadCsv(`getbuy-revenue-${reportFrom}-to-${reportTo}.csv`, [
      ['GetBuy revenue report', reportFrom, reportTo],
      ['Metric', 'Amount or count'],
      ['Verified gross collections', summary.gross_collected],
      ['Collected orders', summary.collected_orders],
      ['Refunds completed', summary.refunds_paid],
      ['Net after completed refunds', summary.net_after_refunds],
      ['Refunds pending', summary.refunds_pending],
      ['Seller payouts sent', summary.seller_paid],
      ['Rider payouts sent', summary.rider_paid],
      ['Manual payouts due', summary.payouts_due],
      [],
      ['Date', 'Type', 'Order ID', 'Signed amount (NGN)', 'Status', 'Description'],
      ...revenueReport.transactions.map((row) => [row.date, row.type, row.order_id, row.amount, row.status, row.description]),
    ]);
  };
  const downloadActivityCsv = () => {
    downloadCsv(`getbuy-admin-activity-${localDateInput()}.csv`, [
      ['Date', 'Administrator', 'Action', 'Entity', 'Entity ID', 'Details'],
      ...activityLog.map((row) => [row.created_at, row.actor_name, row.action, row.entity_type, row.entity_id, JSON.stringify(row.details)]),
    ]);
  };
  const selectedSupportChat = supportChats.find((chat) => chat.id === selectedSupportChatId) || null;
  const canReplyToSelectedSupportChat = Boolean(
    selectedSupportChat
    && session
    && (adminRole === 'super_admin' || selectedSupportChat.assigned_staff_id === session.user.id),
  );
  const canCloseSelectedSupportChat = Boolean(
    selectedSupportChat
    && session
    && (adminRole === 'super_admin' || selectedSupportChat.assigned_staff_id === session.user.id),
  );

  if (!supabaseConfigured) {
    return <Login error="Supabase is not configured. Add the public Supabase URL and anon key to the root .env.local file." />;
  }
  if (checkingRole) return <div className="loading-screen"><div className="spinner" /><span>Checking administrator access…</span></div>;
  if (!session || !authorized) return <Login email={email} setEmail={setEmail} password={password} setPassword={setPassword} onSubmit={signIn} loading={signingIn} error={error} />;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" aria-label="GetBuy Admin home"><img className="brand-logo" src={getBuyLogoInverse} alt="GetBuy" /><span className="brand-light">admin</span></a>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="nav-list" aria-label="Admin sections">
          {tabs.map((item) => (
            <button key={item.id} className={`nav-item ${tab === item.id ? 'nav-item-active' : ''}`} onClick={() => { setTab(item.id); setSearch(''); }}>
              <span className="nav-icon"><Icon name={item.icon} /></span><span>{item.label}</span>
              {item.id === 'stores' && (snapshot?.metrics.pending_verification || 0) > 0 ? <span className="nav-count">{snapshot?.metrics.pending_verification}</span> : null}
              {item.id === 'people' && (snapshot?.metrics.pending_rider_verification || 0) > 0 ? <span className="nav-count">{snapshot?.metrics.pending_rider_verification}</span> : null}
              {item.id === 'support' && supportIssues.filter((issue) => issue.status !== 'resolved').length
                + cancellationRequests.filter((request) => request.status === 'pending').length
                + refundRequests.filter((refund) => ['pending_manual', 'processing'].includes(refund.status)).length > 0
                ? <span className="nav-count">{supportIssues.filter((issue) => issue.status !== 'resolved').length
                  + cancellationRequests.filter((request) => request.status === 'pending').length
                  + refundRequests.filter((refund) => ['pending_manual', 'processing'].includes(refund.status)).length}</span>
                : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="user-chip"><span className="avatar">{(session.user.email || 'A')[0].toUpperCase()}</span><span className="user-details"><b>{adminRole ? ADMIN_ROLE_LABELS[adminRole] : 'Staff'}</b><small>{session.user.email}</small></span></div>
          <button className="sign-out" onClick={() => { void supabase.auth.signOut(); }}>Sign out</button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">GetBuy <span>/</span> Admin <span>/</span> <b>{tabs.find((item) => item.id === tab)?.label}</b></div>
          <div className="topbar-actions"><span className="secure-label"><span /> Role-scoped workspace</span><button className="button button-outline" disabled={loading} onClick={() => void loadDashboard()}><Icon name="refresh" />{loading ? 'Refreshing…' : 'Refresh'}</button></div>
        </header>
        <div className="content">
          <div className="page-heading"><div><p className="eyebrow">GETBUY OPERATIONS</p><h1>{tab === 'overview' ? 'Marketplace overview' : tabs.find((item) => item.id === tab)?.label}</h1><p className="muted">Manage marketplace activity from one secure workspace.</p></div><div className="date-label">{new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</div></div>
          {error ? <div className="alert" role="alert">{error}</div> : null}
          {loading && !snapshot && tab !== 'staff' ? <div className="empty-panel">Loading your workspace…</div> : null}

          {tab === 'overview' && snapshot ? (
            <>
              <div className="metric-grid">
                <MetricCard label="Live orders" value={snapshot.metrics.live_orders} icon="orders" accent="blue" />
                <MetricCard label="Stores" value={snapshot.metrics.stores} icon="stores" accent="green" />
                <MetricCard label="Buyers" value={snapshot.metrics.buyers} icon="people" accent="purple" />
                <MetricCard label="Verified riders online" value={snapshot.metrics.available_riders} icon="people" accent="amber" />
              </div>
              <div className="attention-grid">
                <button className="attention-card" onClick={() => setTab('stores')}><span className="attention-icon amber"><Icon name="check" /></span><span><b>Store verification</b><small>{snapshot.metrics.pending_verification} waiting for review</small></span><i><Icon name="arrow-right" /></i></button>
                <button className="attention-card" onClick={() => setTab('people')}><span className="attention-icon blue"><Icon name="people" /></span><span><b>Rider verification</b><small>{snapshot.metrics.pending_rider_verification} waiting for review</small></span><i><Icon name="arrow-right" /></i></button>
              </div>
              <section className="panel"><div className="section-heading"><div><h2>Recent orders</h2><p>Latest activity across the marketplace</p></div><button className="text-button" onClick={() => setTab('orders')}>View all <Icon name="arrow-right" /></button></div><OrderTable rows={snapshot.orders.slice(0, 8)} /></section>
            </>
          ) : null}

          {tab !== 'overview' && tab !== 'reports' ? <div className="search-bar"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${tab === 'people' ? 'people and riders' : tab === 'support' ? 'support cases and refunds' : tab === 'activity' ? 'activity history' : tab}…`} /></div> : null}

          {tab === 'orders' && snapshot ? <section className="panel"><div className="section-heading"><div><h2>Orders</h2><p>Showing latest {filtered.orders.length} orders</p></div></div><OrderTable rows={filtered.orders} /></section> : null}

          {tab === 'stores' && snapshot ? (
            <>
              <section className="panel"><div className="section-heading"><div><h2>Verification requests</h2><p>Review the store details and submitted images before approval.</p></div><Status value={`${storeRequests.length} pending`} /></div>
                {storeRequests.filter((row) => `${row.store_name} ${row.owner_name} ${row.market_area}`.toLowerCase().includes(search.toLowerCase())).map((request) => (
                  <article className="review-card" key={request.store_id}>
                    <div className="review-card-heading"><div><h3>{request.store_name}</h3><p>{request.category} · {request.market_area}</p></div><Status value="pending review" /></div>
                    <p className="review-detail"><b>Pickup:</b> {request.pickup_details}</p>{request.description ? <p className="review-detail">{request.description}</p> : null}
                    <p className="review-detail"><b>Owner:</b> {request.owner_name} · <a href={`mailto:${request.owner_email}`}>{request.owner_email}</a></p>
                    <div className="document-grid">{request.storefront_photo_url ? <Document label="Storefront or stall" url={request.storefront_photo_url} /> : null}{request.seller_id_url ? <Document label="Seller identity" url={request.seller_id_url} /> : null}</div>
                    {!request.storefront_photo_url || !request.seller_id_url ? <p className="missing-document">Required images are missing; ask the seller to resubmit.</p> : null}
                    <div className="review-actions"><button className="button button-success" disabled={busyId === request.store_id || !request.storefront_photo_url || !request.seller_id_url} onClick={() => void review(request.store_id, 'store', true)}>{busyId === request.store_id ? 'Saving…' : 'Approve store'}</button><button className="button button-danger" disabled={busyId === request.store_id} onClick={() => void review(request.store_id, 'store', false)}>Reject</button></div>
                  </article>
                ))}
                {storeRequests.length === 0 ? <Empty>No store requests are waiting for review.</Empty> : null}
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>All stores</h2><p>{filtered.stores.length} shown · latest 100.</p></div></div>
                <div className="table-wrap"><table><thead><tr><th>STORE</th><th>OWNER</th><th>AREA</th><th>PRODUCTS</th><th>VERIFICATION</th></tr></thead><tbody>
                  {filtered.stores.map((row) => (
                    <tr key={row.id}>
                      <td><b>{row.name}</b><small>{row.category}</small></td><td>{row.owner_name}</td><td>{row.market_area || '—'}</td><td>{row.product_count}</td><td><Status value={row.verification_status} /></td>
                    </tr>
                  ))}
                </tbody></table>{filtered.stores.length === 0 ? <Empty>No matching stores.</Empty> : null}</div>
              </section>
              {adminRole === 'super_admin' ? (
                <section className="panel">
                  <div className="section-heading"><div><h2>Monnify vendor subaccounts</h2><p>Link each store to a subaccount code already created in the same Monnify environment as GetBuy.</p></div></div>
                  <div className="table-wrap"><table><thead><tr><th>STORE</th><th>MONNIFY SUBACCOUNT CODE</th><th /></tr></thead><tbody>
                    {filtered.stores.map((row) => (
                      <tr key={row.id}>
                        <td><b>{row.name}</b></td>
                        <td><input aria-label={`Monnify subaccount code for ${row.name}`} value={storeSubaccountDrafts[row.id] || ''} onChange={(event) => setStoreSubaccountDrafts((current) => ({ ...current, [row.id]: event.target.value }))} placeholder="Enter existing subaccount code" /></td>
                        <td><button className="table-action" disabled={busyId === `monnify-${row.id}` || (storeSubaccountDrafts[row.id] || '').trim() === (storeSubaccounts[row.id] || '')} onClick={() => void saveStoreMonnifySubaccount(row.id)}>{busyId === `monnify-${row.id}` ? 'Saving…' : 'Save'}</button></td>
                      </tr>
                    ))}
                  </tbody></table>{filtered.stores.length === 0 ? <Empty>No matching stores.</Empty> : null}</div>
                </section>
              ) : null}
            </>
          ) : null}

          {tab === 'products' && snapshot ? <section className="panel"><div className="section-heading"><div><h2>Product catalog</h2><p>Hide inappropriate listings or restore products with stock.</p></div></div><div className="table-wrap"><table><thead><tr><th>PRODUCT</th><th>STORE</th><th>PRICE</th><th>STOCK</th><th>STATUS</th><th /></tr></thead><tbody>{filtered.products.map((product) => <tr key={product.id}><td><b>{product.name}</b><small>{product.category}</small></td><td>{product.store_name}</td><td>{money(Number(product.price))} / {product.unit}</td><td>{product.stock_quantity}</td><td><Status value={product.is_available ? 'listed' : 'hidden'} /></td><td><button className="table-action" disabled={busyId === product.id || (!product.is_available && Number(product.stock_quantity) <= 0)} onClick={() => void moderateProduct(product)}>{busyId === product.id ? 'Saving…' : product.is_available ? 'Hide' : 'Restore'}</button></td></tr>)}</tbody></table>{filtered.products.length === 0 ? <Empty>No matching products.</Empty> : null}</div></section> : null}

          {tab === 'people' && snapshot ? (
            <>
              <section className="panel"><div className="section-heading"><div><h2>Rider verification</h2><p>Check the plate against the rider’s licence and current roadworthiness document.</p></div><Status value={`${riderRequests.length} pending`} /></div>
                {riderRequests.filter((row) => `${row.rider_name} ${row.rider_email} ${row.plate_number}`.toLowerCase().includes(search.toLowerCase())).map((request) => (
                  <article className="review-card" key={request.verification_id}>
                    <div className="review-card-heading"><div><h3>{request.rider_name || 'Delivery partner'}</h3><p>Plate number: <b>{request.plate_number}</b> · <a href={`mailto:${request.rider_email}`}>{request.rider_email}</a></p></div><Status value="pending review" /></div>
                    <div className="document-grid three">{request.plate_photo_url ? <Document label="Number plate" url={request.plate_photo_url} /> : null}{request.roadworthiness_photo_url ? <Document label="Roadworthiness" url={request.roadworthiness_photo_url} /> : null}{request.driver_license_photo_url ? <Document label="Driver licence" url={request.driver_license_photo_url} /> : null}</div>
                    {!request.plate_photo_url || !request.roadworthiness_photo_url || !request.driver_license_photo_url ? <p className="missing-document">Required images are missing; do not approve.</p> : null}
                    <div className="review-actions"><button className="button button-success" disabled={busyId === request.verification_id || !request.plate_photo_url || !request.roadworthiness_photo_url || !request.driver_license_photo_url} onClick={() => void review(request.verification_id, 'rider', true)}>{busyId === request.verification_id ? 'Saving…' : 'Approve rider'}</button><button className="button button-danger" disabled={busyId === request.verification_id} onClick={() => void review(request.verification_id, 'rider', false)}>Reject</button></div>
                  </article>
                ))}
                {riderRequests.length === 0 ? <Empty>No rider requests are waiting for review.</Empty> : null}
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>Rider dashboard</h2><p>Delivery partner accounts, verification, and live availability</p></div><Status value={`${filteredRiders.length} shown`} /></div>
                <div className="role-filter-row" aria-label="Filter riders">
                  {([
                    ['all', `All riders · ${snapshot.delivery_partners.length}`],
                    ['available', `Online · ${snapshot.delivery_partners.filter((rider) => rider.is_available).length}`],
                    ['offline', `Offline · ${snapshot.delivery_partners.filter((rider) => !rider.is_available).length}`],
                    ['verified', `Verified · ${snapshot.delivery_partners.filter((rider) => rider.verification_status === 'verified').length}`],
                    ['needs-review', `Needs review · ${snapshot.delivery_partners.filter((rider) => ['pending', 'unverified', 'rejected'].includes(rider.verification_status)).length}`],
                  ] as const).map(([value, label]) => (
                    <button key={value} className={`role-filter ${riderFilter === value ? 'role-filter-active' : ''}`} onClick={() => setRiderFilter(value)}>{label}</button>
                  ))}
                </div>
                <div className="table-wrap"><table><thead><tr><th>RIDER</th><th>ROLE</th><th>VEHICLE</th><th>PLATE</th><th>VERIFICATION</th><th>AVAILABILITY</th></tr></thead><tbody>{filteredRiders.map((rider) => <tr key={rider.id}><td><b>{rider.full_name}</b></td><td><RoleBadge role="delivery" /></td><td>{rider.vehicle_type || '—'}</td><td>{rider.plate_number || '—'}</td><td><Status value={rider.verification_status} /></td><td><Status value={rider.is_available ? 'available' : 'offline'} /></td></tr>)}</tbody></table>{filteredRiders.length === 0 ? <Empty>No riders match this filter.</Empty> : null}</div>
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>People by account type</h2><p>Showing the latest 100 accounts. Use a category to distinguish buyers, sellers, and riders.</p></div><Status value={`${filteredPeople.length} shown`} /></div>
                <div className="role-filter-row" aria-label="Filter people by role">
                  {([
                    ['all', `Everyone · ${peopleCounts.all}`],
                    ['buyer', `Buyers · ${peopleCounts.buyer}`],
                    ['seller', `Sellers · ${peopleCounts.seller}`],
                    ['delivery', `Riders · ${peopleCounts.delivery}`],
                  ] as const).map(([value, label]) => (
                    <button key={value} className={`role-filter ${peopleRoleFilter === value ? 'role-filter-active' : ''}`} onClick={() => setPeopleRoleFilter(value)}>{label}</button>
                  ))}
                </div>
                <div className="table-wrap"><table><thead><tr><th>NAME</th><th>ACCOUNT TYPE</th><th>AREA</th><th>JOINED</th></tr></thead><tbody>{filteredPeople.map((user) => <tr key={user.id}><td><b>{user.full_name || 'Unnamed account'}</b></td><td><RoleBadge role={user.role} /></td><td>{user.area || '—'}</td><td>{new Date(user.created_at).toLocaleDateString()}</td></tr>)}</tbody></table>{filteredPeople.length === 0 ? <Empty>No accounts match this role and search.</Empty> : null}</div>
              </section>
            </>
          ) : null}
          {tab === 'support' ? (
            <>
              {adminRole !== 'finance' ? (
                <>
              <section className="panel">
                <div className="section-heading">
                  <div><h2>Live customer chats</h2><p>Open conversations are assigned round-robin. Claim an unassigned chat to respond.</p></div>
                  <div className="review-actions">
                    <Status value={`${supportChats.length} open`} />
                    <button className="button button-outline" disabled={supportChatLoading} onClick={() => void loadSupportChats()}>{supportChatLoading ? 'Refreshing…' : 'Refresh chats'}</button>
                  </div>
                </div>
                {supportChatError ? <div className="alert" role="alert">{supportChatError}</div> : null}
                {supportChatNotice ? <div className="success-notice" role="status">{supportChatNotice}</div> : null}
                <div className="live-chat-grid">
                  <div className="live-chat-list" aria-label="Open customer chats">
                    {supportChats.map((chat) => (
                      <button
                        className={`live-chat-item${selectedSupportChatId === chat.id ? ' live-chat-item-selected' : ''}`}
                        key={chat.id}
                        aria-pressed={selectedSupportChatId === chat.id}
                        onClick={() => setSelectedSupportChatId(chat.id)}
                      >
                        <span className="live-chat-item-heading">
                          <b>Buyer {chat.customer_id.slice(0, 8).toUpperCase()}</b>
                          <span>{chat.assigned_staff_id === session?.user.id ? 'Assigned to you' : chat.assigned_staff_id ? 'Assigned' : 'Unassigned'}</span>
                        </span>
                        <small>Last message {new Date(chat.last_message_at).toLocaleString()}</small>
                      </button>
                    ))}
                    {!supportChatLoading && supportChats.length === 0 ? <p className="mailbox-empty">No open live chats.</p> : null}
                    {supportChatLoading && supportChats.length === 0 ? <p className="mailbox-empty">Loading chats…</p> : null}
                  </div>
                  <div className="live-chat-detail">
                    {selectedSupportChat ? (
                      <>
                        <div className="live-chat-heading">
                          <div>
                            <h3>Buyer {selectedSupportChat.customer_id.slice(0, 8).toUpperCase()}</h3>
                            <p>{selectedSupportChat.assigned_staff_id === session?.user.id
                              ? 'Assigned to you'
                              : selectedSupportChat.assigned_staff_id
                                ? 'Assigned to another support teammate'
                                : 'Unassigned chat'}</p>
                          </div>
                          <div className="review-actions">
                            {!selectedSupportChat.assigned_staff_id ? (
                              <button className="button button-primary" disabled={supportChatBusyId === selectedSupportChat.id} onClick={() => void claimSupportChat(selectedSupportChat.id)}>
                                {supportChatBusyId === selectedSupportChat.id ? 'Claiming…' : 'Claim chat'}
                              </button>
                            ) : null}
                            {canCloseSelectedSupportChat ? (
                              <button className="button button-outline" disabled={supportChatBusyId === selectedSupportChat.id} onClick={() => void closeSupportChat(selectedSupportChat.id)}>
                                {supportChatBusyId === selectedSupportChat.id ? 'Saving…' : 'Close chat'}
                              </button>
                            ) : null}
                          </div>
                        </div>
                        <div className="live-chat-feed" aria-live="polite">
                          {supportChatMessages.map((message) => (
                            <article
                              className={`live-chat-message${message.sender_type === 'staff' ? ' live-chat-message-staff' : ''}${message.sender_type === 'customer' ? ' live-chat-message-customer' : ''}`}
                              key={message.id}
                            >
                              <b>{message.sender_type === 'customer' ? 'Customer' : message.sender_type === 'bot' ? 'GetBuy assistant' : 'You'}</b>
                              <p>{message.body}</p>
                              <small>{new Date(message.created_at).toLocaleString()}</small>
                            </article>
                          ))}
                          {supportChatMessages.length === 0 ? <p className="mailbox-empty">No messages in this chat yet.</p> : null}
                        </div>
                        {canReplyToSelectedSupportChat ? (
                          <div className="live-chat-reply">
                            <label className="support-field">Reply to customer<textarea maxLength={2000} value={supportChatDraft} onChange={(event) => setSupportChatDraft(event.target.value)} placeholder="Write a reply" /></label>
                            <div className="review-actions">
                              <button className="button button-primary" disabled={supportChatSending || !supportChatDraft.trim()} onClick={() => void sendSupportChatReply()}>
                                {supportChatSending ? 'Sending…' : 'Send reply'}
                              </button>
                            </div>
                          </div>
                        ) : selectedSupportChat.assigned_staff_id ? (
                          <p className="mailbox-empty">This chat is assigned to another support teammate.</p>
                        ) : null}
                      </>
                    ) : <p className="mailbox-empty">Select an open chat to read and reply.</p>}
                  </div>
                </div>
              </section>
              <section className="panel">
                <div className="section-heading">
                  <div><h2>Customer email</h2><p>Shared inbox: support@getbuy.com.ng · Replies are sent from this address.</p></div>
                  <button className="button button-outline" disabled={supportEmailLoading} onClick={() => void loadSupportMailbox()}>{supportEmailLoading ? 'Refreshing…' : 'Refresh inbox'}</button>
                </div>
                {supportEmailError ? <div className="alert" role="alert">{supportEmailError}</div> : null}
                {supportEmailNotice ? <div className="success-notice" role="status">{supportEmailNotice}</div> : null}
                <div className="mailbox-grid">
                  <div className="mailbox-list" aria-label="Support inbox messages">
                    {supportEmails.map((message) => (
                      <button
                        className={`mailbox-item${selectedSupportEmailUid === message.uid ? ' mailbox-item-selected' : ''}`}
                        key={message.uid}
                        aria-pressed={selectedSupportEmailUid === message.uid}
                        onClick={() => void openSupportEmail(message)}
                      >
                        <span className="mailbox-item-top"><b>{message.from}</b>{message.unread ? <span className="mailbox-unread">New</span> : null}</span>
                        <span className="mailbox-subject">{message.subject}</span>
                        <span className="mailbox-date">{message.receivedAt ? new Date(message.receivedAt).toLocaleString() : 'Date unavailable'}</span>
                      </button>
                    ))}
                    {!supportEmailLoading && supportEmails.length === 0 ? <p className="mailbox-empty">No emails in the support inbox.</p> : null}
                    {supportEmailLoading && supportEmails.length === 0 ? <p className="mailbox-empty">Loading inbox…</p> : null}
                  </div>
                  <div className="mailbox-detail">
                    {supportEmailReading ? <p className="mailbox-empty">Loading email…</p> : null}
                    {!supportEmailReading && selectedSupportEmail ? (
                      <>
                        <div className="mailbox-message-heading">
                          <h3>{selectedSupportEmail.subject}</h3>
                          <p>From {selectedSupportEmail.from}</p>
                          <p>{selectedSupportEmail.receivedAt ? new Date(selectedSupportEmail.receivedAt).toLocaleString() : 'Date unavailable'}</p>
                        </div>
                        <pre className="mailbox-message-body">{selectedSupportEmail.body}</pre>
                        {selectedSupportEmail.attachments.length ? (
                          <div className="mailbox-attachments">
                            <b>Attachments</b>
                            <p>{selectedSupportEmail.attachments.join(', ')}</p>
                            <a href="https://mail.hostinger.com/" target="_blank" rel="noreferrer">Open Hostinger Webmail to download attachments</a>
                          </div>
                        ) : null}
                        <label className="support-field">Reply<textarea maxLength={10000} value={supportEmailReply} onChange={(event) => setSupportEmailReply(event.target.value)} placeholder="Write a reply to the customer" /></label>
                        <div className="review-actions">
                          <button className="button button-primary" disabled={supportEmailSending || !supportEmailReply.trim()} onClick={() => void sendSupportEmailReply()}>
                            {supportEmailSending ? 'Sending…' : 'Send reply'}
                          </button>
                        </div>
                      </>
                    ) : null}
                    {!supportEmailReading && !selectedSupportEmail ? <p className="mailbox-empty">Select an email to read and reply.</p> : null}
                  </div>
                </div>
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>Buyer issue reports</h2><p>Order-linked reports from customers. Replies and status changes appear in the buyer’s order details when they reopen the order.</p></div><Status value={`${supportIssues.filter((issue) => issue.status !== 'resolved').length} open`} /></div>
                {supportNotice ? <div className="success-notice" role="status">{supportNotice}</div> : null}
                {filtered.supportIssues.map((issue) => (
                  <article className="review-card" key={issue.id}>
                    <div className="review-card-heading"><div><h3>Order #{issue.order_id.slice(0, 8).toUpperCase()}</h3><p>{issue.issue_type.replaceAll('_', ' ')} · {issue.buyer_name || `Buyer ${issue.buyer_id.slice(0, 8).toUpperCase()}`} · {new Date(issue.created_at).toLocaleString()}</p></div><Status value={issue.status} /></div>
                    <p className="review-detail">{issue.description}</p>
                    <label className="support-field">Reply to buyer<textarea maxLength={1000} value={supportIssueNotes[issue.id] ?? issue.admin_note} onChange={(event) => setSupportIssueNotes((current) => ({ ...current, [issue.id]: event.target.value }))} placeholder="Write an update the buyer can see in the app" /></label>
                    <div className="review-actions">
                      {(['open', 'in_review', 'resolved'] as const).map((status) => (
                        <button className={`button ${status === 'resolved' ? 'button-success' : 'button-outline'}`} key={status} disabled={busyId === issue.id} onClick={() => void updateSupportIssue(issue, status)}>{busyId === issue.id ? 'Saving…' : `Save as ${status.replaceAll('_', ' ')}`}</button>
                      ))}
                    </div>
                  </article>
                ))}
                {filtered.supportIssues.length === 0 ? <Empty>{supportIssues.length === 0 ? 'No buyer issue reports have been submitted.' : 'No reports match your search.'}</Empty> : null}
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>Cancellation requests</h2><p>Review and respond to customer cancellation requests.</p></div><Status value={`${cancellationRequests.filter((request) => request.status === 'pending').length} pending`} /></div>
                {filtered.cancellations.map((request) => (
                  <article className="review-card" key={request.id}>
                    <div className="review-card-heading"><div><h3>Order #{request.order_id.slice(0, 8).toUpperCase()}</h3><p>{request.buyer_name || `Buyer ${request.buyer_id.slice(0, 8).toUpperCase()}`} · {new Date(request.created_at).toLocaleString()}</p></div><Status value={request.status} /></div>
                    <p className="review-detail">{request.reason}</p>
                    {request.status === 'pending' ? (
                      <>
                        <label className="support-field">Note for buyer<textarea maxLength={1000} value={cancellationNotes[request.id] ?? request.admin_note} onChange={(event) => setCancellationNotes((current) => ({ ...current, [request.id]: event.target.value }))} placeholder="Explain your decision" /></label>
                        <div className="review-actions">
                          <button className="button button-outline" disabled={busyId === request.id} onClick={() => void reviewCancellation(request, false)}>Decline</button>
                          <button className="button button-success" disabled={busyId === request.id} onClick={() => void reviewCancellation(request, true)}>{busyId === request.id ? 'Saving…' : 'Approve cancellation'}</button>
                        </div>
                      </>
                    ) : request.admin_note ? <p className="review-detail"><b>Response:</b> {request.admin_note}</p> : null}
                  </article>
                ))}
                {filtered.cancellations.length === 0 ? <Empty>{cancellationRequests.length === 0 ? 'No cancellation requests have been submitted.' : 'No requests match your search.'}</Empty> : null}
              </section>
                </>
              ) : null}
              {adminRole !== 'customer_service' ? (
              <section className="panel">
                <div className="section-heading"><div><h2>Manual refunds</h2><p>Update refund cases after processing them through the payment provider.</p></div><Status value={`${refundRequests.filter((refund) => ['pending_manual', 'processing'].includes(refund.status)).length} open`} /></div>
                <p className="finance-warning">Complete the refund with the payment provider before selecting “refunded”. Enter the provider reference so the customer and support team can verify it.</p>
                {filtered.refunds.map((refund) => {
                  const draft = refundDrafts[refund.id] || {
                    status: refund.status === 'pending_manual' ? 'processing' : refund.status,
                    reference: refund.provider_reference || '',
                    note: refund.admin_note || '',
                  };
                  return (
                    <article className="review-card" key={refund.id}>
                      <div className="review-card-heading"><div><h3>Order #{refund.order_id.slice(0, 8).toUpperCase()} · {money(Number(refund.amount))}</h3><p>{refund.buyer_name || `Buyer ${refund.buyer_id.slice(0, 8).toUpperCase()}`} · {new Date(refund.created_at).toLocaleString()}</p></div><Status value={refund.status.replaceAll('_', ' ')} /></div>
                      {['pending_manual', 'processing'].includes(refund.status) ? (
                        <>
                          <label className="support-field">Refund status<select value={draft.status} onChange={(event) => setRefundDrafts((current) => ({ ...current, [refund.id]: { ...draft, status: event.target.value } }))}><option value="processing">Processing</option><option value="refunded">Refunded</option><option value="rejected">Rejected</option></select></label>
                          <label className="support-field">Provider reference<input value={draft.reference} onChange={(event) => setRefundDrafts((current) => ({ ...current, [refund.id]: { ...draft, reference: event.target.value } }))} placeholder="Required when marking refunded" /></label>
                          <label className="support-field">Note for buyer<textarea maxLength={1000} value={draft.note} onChange={(event) => setRefundDrafts((current) => ({ ...current, [refund.id]: { ...draft, note: event.target.value } }))} placeholder="Explain the refund update" /></label>
                          <div className="review-actions"><button className="button button-primary" disabled={busyId === refund.id || (draft.status === 'refunded' && !draft.reference.trim())} onClick={() => void updateRefund(refund)}>{busyId === refund.id ? 'Saving…' : 'Save refund update'}</button></div>
                        </>
                      ) : (
                        <p className="review-detail">{refund.admin_note || 'No note was recorded.'}{refund.provider_reference ? ` · Reference: ${refund.provider_reference}` : ''}</p>
                      )}
                    </article>
                  );
                })}
                {filtered.refunds.length === 0 ? <Empty>{refundRequests.length === 0 ? 'No refund cases have been submitted.' : 'No cases match your search.'}</Empty> : null}
              </section>
              ) : null}
            </>
          ) : null}
          {tab === 'reports' && revenueReport ? (
            <>
              <section className="panel">
                <div className="section-heading">
                  <div><h2>Verified revenue and payouts</h2><p>Collections exclude simulated payments and cash orders without a confirmed rider remittance. This is not GetBuy profit; platform commission is not currently configured.</p></div>
                  <button className="button button-primary" onClick={downloadRevenueCsv}>Download CSV</button>
                </div>
                <div className="report-period">
                  <label>From<input type="date" value={reportFrom} max={reportTo} onChange={(event) => setReportFrom(event.target.value)} /></label>
                  <label>To<input type="date" value={reportTo} min={reportFrom} max={localDateInput()} onChange={(event) => setReportTo(event.target.value)} /></label>
                  <span>{reportFrom} through {reportTo}</span>
                </div>
                <div className="metric-grid report-metrics">
                  <MoneyMetricCard label="Verified collections" value={revenueReport.summary.gross_collected} />
                  <MoneyMetricCard label="Completed refunds" value={revenueReport.summary.refunds_paid} />
                  <MoneyMetricCard label="Net after refunds" value={revenueReport.summary.net_after_refunds} />
                  <MoneyMetricCard label="Refunds pending" value={revenueReport.summary.refunds_pending} />
                  <MoneyMetricCard label="Seller payouts sent" value={revenueReport.summary.seller_paid} />
                  <MoneyMetricCard label="Rider payouts sent" value={revenueReport.summary.rider_paid} />
                  <MoneyMetricCard label="Manual payouts due" value={revenueReport.summary.payouts_due} />
                  <MetricCard label="Verified orders" value={revenueReport.summary.collected_orders} icon="orders" accent="blue" />
                </div>
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>Transactions</h2><p>Collections are positive; refunds and payouts are negative. Showing {filtered.transactions.length} records for the selected period.</p></div></div>
                <div className="table-wrap"><table><thead><tr><th>DATE</th><th>TYPE</th><th>ORDER</th><th>AMOUNT</th><th>STATUS</th><th>DESCRIPTION</th></tr></thead><tbody>
                  {filtered.transactions.map((row, index) => <tr key={`${row.type}-${row.order_id}-${row.date}-${index}`}><td>{new Date(row.date).toLocaleString()}</td><td>{row.type.replaceAll('_', ' ')}</td><td>#{row.order_id.slice(0, 8).toUpperCase()}</td><td><b>{money(Number(row.amount))}</b></td><td><Status value={row.status.replaceAll('_', ' ')} /></td><td>{row.description.replaceAll('_', ' ')}</td></tr>)}
                </tbody></table>{filtered.transactions.length === 0 ? <Empty>No transactions match this date range and search.</Empty> : null}</div>
              </section>
            </>
          ) : null}
          {tab === 'activity' ? (
            <section className="panel">
              <div className="section-heading"><div><h2>Administrator activity</h2><p>Recent administrative changes, including verification, order support, refunds, and payouts. Latest {activityLog.length} events.</p></div><button className="button button-primary" disabled={activityLog.length === 0} onClick={downloadActivityCsv}>Download CSV</button></div>
              <div className="table-wrap"><table><thead><tr><th>DATE</th><th>ADMINISTRATOR</th><th>ACTION</th><th>AREA</th><th>RECORD</th><th>CHANGE</th></tr></thead><tbody>
                {activityLog.filter((row) => `${row.actor_name} ${row.action} ${row.entity_type} ${row.entity_id} ${JSON.stringify(row.details)}`.toLowerCase().includes(search.toLowerCase())).map((row) => <tr key={row.id}><td>{new Date(row.created_at).toLocaleString()}</td><td>{row.actor_name}</td><td>{row.action}</td><td>{row.entity_type.replaceAll('_', ' ')}</td><td><code>{row.entity_id.slice(0, 12)}</code></td><td>{Object.entries(row.details).map(([key, value]) => `${key.replaceAll('_', ' ')}: ${String(value)}`).join(' · ') || '—'}</td></tr>)}
              </tbody></table>{activityLog.length === 0 ? <Empty>No administrator actions have been recorded yet.</Empty> : null}</div>
            </section>
          ) : null}
          {tab === 'staff' ? (
            <>
              <section className="panel">
                <div className="section-heading"><div><h2>Grant staff access</h2><p>Invite a new team member or assign a role to an existing GetBuy account. Staff use their own email and password.</p></div></div>
                {staffNotice ? <div className="success-notice" role="status">{staffNotice}</div> : null}
                <form className="collection-account-form" onSubmit={(event) => {
                  event.preventDefault();
                  setBusyId('staff-invite');
                  void manageStaff({ action: 'invite', email: staffEmail, role: staffRole }).finally(() => setBusyId(''));
                }}>
                  <label>Staff email<input type="email" autoComplete="email" maxLength={254} required value={staffEmail} onChange={(event) => setStaffEmail(event.target.value)} placeholder="name@example.com" /></label>
                  <label>Role<select value={staffRole} onChange={(event) => {
                    if (isStaffRole(event.target.value)) setStaffRole(event.target.value);
                  }}>{STAFF_ROLES.map((role) => <option key={role} value={role}>{ADMIN_ROLE_LABELS[role]}</option>)}</select></label>
                  <button className="button button-primary" disabled={busyId === 'staff-invite'}>{busyId === 'staff-invite' ? 'Saving…' : 'Invite staff member'}</button>
                </form>
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>Team access</h2><p>Only super administrators can view and manage staff roles.</p></div><Status value={`${staffMembers.length} staff accounts`} /></div>
                <div className="table-wrap"><table><thead><tr><th>EMAIL</th><th>ROLE</th><th>ADDED</th><th>ACCESS</th></tr></thead><tbody>
                  {staffMembers.filter((member) => `${member.email} ${ADMIN_ROLE_LABELS[member.role]}`.toLowerCase().includes(search.toLowerCase())).map((member) => (
                    <tr key={member.user_id}>
                      <td><b>{member.email || 'Email unavailable'}</b></td>
                      <td>{member.role === 'super_admin' ? ADMIN_ROLE_LABELS[member.role] : (
                        <select aria-label={`Role for ${member.email}`} value={member.role} disabled={busyId === member.user_id} onChange={(event) => {
                          if (isStaffRole(event.target.value)) updateStaffRole(member, event.target.value);
                        }}>{STAFF_ROLES.map((role) => <option key={role} value={role}>{ADMIN_ROLE_LABELS[role]}</option>)}</select>
                      )}</td>
                      <td>{new Date(member.created_at).toLocaleDateString()}</td>
                      <td>{member.role === 'super_admin'
                        ? <Status value="Protected" />
                        : <button className="button button-danger" disabled={busyId === member.user_id} onClick={() => revokeStaffAccess(member)}>Revoke access</button>}</td>
                    </tr>
                  ))}
                </tbody></table>
                  {staffMembers.length === 0 ? <Empty>{loading ? 'Loading staff access…' : 'No staff memberships are configured.'}</Empty> : null}
                  {staffMembers.length > 0 && staffMembers.filter((member) => `${member.email} ${ADMIN_ROLE_LABELS[member.role]}`.toLowerCase().includes(search.toLowerCase())).length === 0 ? <Empty>No staff members match your search.</Empty> : null}
                </div>
              </section>
            </>
          ) : null}
          {tab === 'payouts' ? (
            <>
              <section className="panel">
                <div className="section-heading"><div><h2>GetBuy COD collection account</h2><p>Riders transfer the full cash collected from buyers to this account.</p></div></div>
                {collectionAccountNotice ? <div className="success-notice" role="status">{collectionAccountNotice}</div> : null}
                <div className="collection-account-form">
                  <label>Bank name<input value={collectionBankName} onChange={(event) => setCollectionBankName(event.target.value)} placeholder="Bank name" /></label>
                  <label>Account holder<input value={collectionAccountName} onChange={(event) => setCollectionAccountName(event.target.value)} placeholder="Business account name" /></label>
                  <label>10-digit account number<input inputMode="numeric" value={collectionAccountNumber} onChange={(event) => setCollectionAccountNumber(event.target.value)} placeholder="0123456789" /></label>
                  <button className="button button-primary" disabled={busyId === 'collection-account'} onClick={() => void saveCollectionAccount()}>{busyId === 'collection-account' ? 'Saving…' : 'Save collection account'}</button>
                </div>
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>Cash remittances</h2><p>Confirm the rider’s transfer of the full cash collected from each buyer.</p></div><Status value={`${finance.remittances.length} awaiting review`} /></div>
                {finance.remittances.filter((row) => `${row.order_id} ${row.rider_name} ${row.rider_email} ${row.transfer_reference}`.toLowerCase().includes(search.toLowerCase())).map((row) => (
                  <article className="review-card" key={row.id}>
                    <div className="review-card-heading"><div><h3>Order #{row.order_id.slice(0, 8).toUpperCase()} · {money(Number(row.expected_amount))}</h3><p>Rider: {row.rider_name} · <a href={`mailto:${row.rider_email}`}>{row.rider_email}</a></p></div><Status value="pending review" /></div>
                    <p className="review-detail"><b>Transfer reference:</b> {row.transfer_reference} · Submitted {new Date(row.submitted_at).toLocaleString()}</p>
                    <div className="review-actions">
                      <button className="button button-success" disabled={busyId === row.id} onClick={() => void reviewRemittance(row.id, true)}>{busyId === row.id ? 'Saving…' : 'Confirm received'}</button>
                      <button className="button button-danger" disabled={busyId === row.id} onClick={() => void reviewRemittance(row.id, false)}>Reject reference</button>
                    </div>
                  </article>
                ))}
                {finance.remittances.length === 0 ? <Empty>No cash remittances are awaiting review.</Empty> : null}
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>Monnify seller settlements</h2><p>Verify each seller’s settlement in Monnify before recording it here.</p></div><Status value={`${sellerSettlementQueue.length} awaiting confirmation`} /></div>
                <p className="finance-warning">Buyer payment verification does not prove that Monnify settled funds to the seller. Check the Monnify settlement or statement record; do not use the buyer payment reference as settlement proof. Confirming here records the check only and does not send money.</p>
                {sellerSettlementNotice ? <div className="success-notice" role="status">{sellerSettlementNotice}</div> : null}
                {filtered.sellerSettlements.map((row) => (
                  <article className="review-card payout-card" key={row.split_id}>
                    <div className="review-card-heading">
                      <div>
                        <h3>{row.store_name} · {money(row.amount)}</h3>
                        <p>Order #{row.order_id.slice(0, 8).toUpperCase()} · {row.seller_name} · {row.seller_email}</p>
                      </div>
                      <Status value="awaiting Monnify confirmation" />
                    </div>
                    <p className="review-detail">
                      <b>Buyer payment reference:</b> {row.payment_reference || 'Unavailable'}
                      {row.buyer_paid_at ? ` · Verified ${new Date(row.buyer_paid_at).toLocaleString()}` : ''}
                    </p>
                    <div className="payout-transfer-row">
                      <input
                        aria-label={`Monnify settlement reference for order ${row.order_id.slice(0, 8)}`}
                        value={sellerSettlementReferences[row.split_id] || ''}
                        onChange={(event) => setSellerSettlementReferences((current) => ({ ...current, [row.split_id]: event.target.value }))}
                        placeholder="Monnify settlement / statement reference"
                        maxLength={120}
                      />
                      <button
                        className="button button-success"
                        disabled={busyId === row.split_id || !(sellerSettlementReferences[row.split_id] || '').trim()}
                        onClick={() => void confirmSellerSettlement(row.split_id)}
                      >
                        {busyId === row.split_id ? 'Recording…' : 'Confirm settlement'}
                      </button>
                    </div>
                  </article>
                ))}
                {filtered.sellerSettlements.length === 0 ? <Empty>No Monnify seller settlements are awaiting confirmation.</Empty> : null}
              </section>
              <section className="panel">
                <div className="section-heading"><div><h2>Seller and rider payouts</h2><p>Seller product payments go to linked Monnify subaccounts. Rider fees use the fixed delivery fee for each pickup location.</p></div><Status value={`${filtered.payouts.length} due`} /></div>
                <p className="finance-warning">Monnify rider transfers start only after the buyer confirms receipt. Transfers still processing must not be paid manually. Cash orders require confirmed rider remittance; seller payouts and exceptions can be handled manually.</p>
                {filtered.payouts.map((row) => {
                  const buyerAndPaymentConfirmed = row.remittance_status === 'confirmed' || row.remittance_status === 'payment_verified';
                  const transferInProgress = row.payout_type === 'rider' && row.monnify_transfer_status === 'processing';
                  const canPay = !transferInProgress && buyerAndPaymentConfirmed && Boolean(row.bank_name && row.account_name && row.account_number);
                  const payoutStatusLabel = transferInProgress
                    ? 'Monnify transfer processing'
                    : row.monnify_transfer_status === 'failed'
                      ? 'Monnify transfer failed · review'
                      : row.remittance_status === 'waiting_for_buyer'
                        ? 'waiting for buyer confirmation'
                        : row.remittance_status === 'payment_verified'
                          ? 'payment verified'
                          : row.remittance_status === 'confirmed'
                            ? 'remittance confirmed'
                            : 'waiting for remittance';
                  return (
                    <article className="review-card payout-card" key={row.id}>
                      <div className="review-card-heading"><div><h3>{row.payout_type === 'seller' ? 'Store owner' : 'Delivery rider'} payout · {money(Number(row.amount))}</h3><p>Order #{row.order_id.slice(0, 8).toUpperCase()} · {row.beneficiary_name} · {row.beneficiary_email}</p></div><Status value={payoutStatusLabel} /></div>
                      {row.payout_type === 'seller' ? <p className="review-detail"><b>Store(s):</b> {row.store_names || 'Store not found'} · <b>Owner:</b> {row.beneficiary_name}</p> : null}
                      {row.monnify_transfer_error ? <p className="missing-document">{row.monnify_transfer_error}</p> : null}
                      <p className="review-detail"><b>Bank:</b> {row.bank_name || 'Not provided'} · <b>Account:</b> {row.account_name || 'Not provided'} · <b>Number:</b> {row.account_number || 'Not provided'}</p>
                      {!row.bank_name || !row.account_name || !row.account_number ? <p className="missing-document">Recipient must save valid payout bank details before transfer.</p> : null}
                      <div className="payout-transfer-row">
                        <input aria-label="Bank transfer reference" value={transferReferences[row.id] || ''} onChange={(event) => setTransferReferences((current) => ({ ...current, [row.id]: event.target.value }))} placeholder="Bank transfer reference" />
                        <button className="button button-success" disabled={busyId === row.id || !canPay || !(transferReferences[row.id] || '').trim()} onClick={() => void payPayout(row.id)}>{transferInProgress ? 'Monnify processing…' : busyId === row.id ? 'Saving…' : 'Record payout sent'}</button>
                      </div>
                    </article>
                  );
                })}
                {filtered.payouts.length === 0 ? <Empty>No due payouts match your search.</Empty> : null}
              </section>
            </>
          ) : null}
          <footer className="footer-note">GETBUY POWERED BY STRATOS LIMITED. · Secure marketplace operations</footer>
        </div>
      </main>
    </div>
  );
}

function Login({
  email = '',
  setEmail,
  password = '',
  setPassword,
  onSubmit,
  loading = false,
  error = '',
}: {
  email?: string;
  setEmail?: (value: string) => void;
  password?: string;
  setPassword?: (value: string) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  loading?: boolean;
  error?: string;
}) {
  const canSubmit = Boolean(onSubmit && setEmail && setPassword);
  return (
    <main className="login-screen">
      <section className="login-card">
        <a className="brand login-brand" href="#"><img className="brand-logo" src={getBuyLogo} alt="GetBuy" /><span className="brand-light">admin</span></a>
        <p className="eyebrow">PRIVATE OPERATIONS PORTAL</p>
        <h1>Welcome back</h1>
        <p className="muted">Sign in with the individual GetBuy account assigned to your staff role.</p>
        {error ? <div className="alert" role="alert">{error}</div> : null}
        {canSubmit ? (
          <form onSubmit={onSubmit}>
            <label>Email address<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail?.(event.target.value)} placeholder="name@example.com" /></label>
            <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword?.(event.target.value)} placeholder="Your password" /></label>
            <button className="button button-primary login-submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in securely'}</button>
          </form>
        ) : null}
        <p className="login-footnote">GETBUY POWERED BY STRATOS LIMITED.<br />Access is limited to staff accounts with an assigned role.</p>
      </section>
    </main>
  );
}

function MetricCard({ label, value, icon, accent }: { label: string; value: number; icon: IconName; accent: string }) {
  return <article className="metric-card"><span className={`metric-icon ${accent}`}><Icon name={icon} /></span><span className="metric-label">{label}</span><b className="metric-value">{value.toLocaleString()}</b><span className="metric-caption">Marketplace total</span></article>;
}

function MoneyMetricCard({ label, value }: { label: string; value: number }) {
  return <article className="metric-card money-metric-card"><span className="metric-icon green">₦</span><span className="metric-label">{label}</span><b className="metric-value">{money(Number(value))}</b><span className="metric-caption">Selected reporting period</span></article>;
}

function Document({ label, url }: { label: string; url: string }) {
  return <a className="document" href={url} target="_blank" rel="noreferrer"><img src={url} alt={label} /><span>{label} <small>Open image <Icon name="external" /></small></span></a>;
}

function OrderTable({ rows }: { rows: Snapshot['orders'] }) {
  return <div className="table-wrap"><table><thead><tr><th>ORDER</th><th>BUYER</th><th>ITEMS</th><th>TOTAL</th><th>PAYMENT</th><th>STATUS</th><th>DATE</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><b>#{row.id.slice(0, 8).toUpperCase()}</b></td><td>{row.buyer_name}</td><td>{row.item_count}</td><td><b>{money(Number(row.total))}</b></td><td>{row.payment_method.replaceAll('_', ' ')}</td><td><Status value={row.status} /></td><td>{new Date(row.created_at).toLocaleDateString()}</td></tr>)}</tbody></table>{rows.length === 0 ? <Empty>No orders to show.</Empty> : null}</div>;
}

function Empty({ children }: { children: string }) {
  return <div className="empty-panel">{children}</div>;
}
