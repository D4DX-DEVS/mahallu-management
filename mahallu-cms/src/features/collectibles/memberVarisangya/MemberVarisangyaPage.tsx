import { useSearchParams } from 'react-router-dom';
import { FiActivity, FiList, FiCreditCard, FiUserCheck } from 'react-icons/fi';
import MemberVarisangyaList from './MemberVarisangyaList';
import MemberVarisangyaTransactions from './MemberVarisangyaTransactions';
import MemberVarisangyaWallet from './MemberVarisangyaWallet';
import PersonalVarisangyaPlans from './PersonalVarisangyaPlans';
import PageHeader from '@/components/layout/PageHeader';
import Tabs from '@/components/ui/Tabs';

export type MemberVarisangyaView = 'setup' | 'transactions' | 'list' | 'wallet';

const VIEW_OPTIONS: { value: MemberVarisangyaView; label: string; icon: React.ReactNode }[] = [
  { value: 'setup', label: 'Personal varisangya', icon: <FiUserCheck className="h-4 w-4" /> },
  { value: 'transactions', label: 'Transactions', icon: <FiActivity className="h-4 w-4" /> },
  { value: 'list', label: 'List', icon: <FiList className="h-4 w-4" /> },
  { value: 'wallet', label: 'Wallet History', icon: <FiCreditCard className="h-4 w-4" /> },
];

export default function MemberVarisangyaPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = (searchParams.get('view') as MemberVarisangyaView) || 'setup';
  const memberId = searchParams.get('memberId');

  const setView = (newView: MemberVarisangyaView) => {
    const next = new URLSearchParams(searchParams);
    next.set('view', newView);
    if (newView === 'list' || newView === 'setup') {
      next.delete('memberId');
    }
    setSearchParams(next);
  };

  const validView = VIEW_OPTIONS.some((o) => o.value === view) ? view : 'setup';

  return (
    <>
      <PageHeader
        title="Member varisangya"
        description="A member's own varisangya, paid on top of the family's: who pays it, payments, transactions and wallet history."
      />

      <div className="mb-4">
        <Tabs
          variant="segmented"
          ariaLabel="Member varisangya view"
          value={validView}
          onChange={(value) => setView(value as MemberVarisangyaView)}
          items={VIEW_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label, icon: opt.icon }))}
        />
      </div>

      {validView === 'setup' && <PersonalVarisangyaPlans />}
      {validView === 'list' && <MemberVarisangyaList />}
      {validView === 'transactions' && <MemberVarisangyaTransactions />}
      {validView === 'wallet' && <MemberVarisangyaWallet />}
    </>
  );
}
