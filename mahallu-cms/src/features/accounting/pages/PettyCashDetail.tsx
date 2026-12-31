import { useState, useEffect } from 'react';
import { FiPlus, FiRefreshCw } from 'react-icons/fi';
import { useParams, useNavigate } from 'react-router-dom';
import Card from '@/components/ui/Card';
import StatCard from '@/components/ui/StatCard';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { PageSkeleton } from '@/components/ui/Skeleton';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { pettyCashService, PettyCashFund, PettyCashTransaction } from '@/services/pettyCashService';
import { toast } from '@/store/toastStore';
import { errorMessage } from '@/utils/errors';
import PageHeader from '@/components/layout/PageHeader';
import { toTitleCase } from '@/utils/format';

export default function PettyCashDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [fund, setFund] = useState<PettyCashFund | null>(null);
  const [transactions, setTransactions] = useState<PettyCashTransaction[]>([]);
  const [showExpense, setShowExpense] = useState(false);
  const [expenseForm, setExpenseForm] = useState({
    amount: '',
    description: '',
    receiptNo: '',
    date: new Date().toISOString().split('T')[0],
  });
  const [saving, setSaving] = useState(false);
  const [replenishing, setReplenishing] = useState(false);
  const [showReplenishDialog, setShowReplenishDialog] = useState(false);

  useEffect(() => {
    if (id) {
      fetchFund();
      fetchTransactions();
    }
  }, [id]);

  const fetchFund = async () => {
    try {
      setLoading(true);
      const data = await pettyCashService.getById(id!);
      setFund(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const fetchTransactions = async () => {
    try {
      const data = await pettyCashService.getTransactions(id!);
      setTransactions(data);
    } catch (err) {
      console.error(err);
    }
  };

  const handleRecordExpense = async () => {
    if (!expenseForm.amount || !expenseForm.description) return;
    try {
      setSaving(true);
      await pettyCashService.recordExpense(id!, {
        amount: Number(expenseForm.amount),
        description: expenseForm.description,
        receiptNo: expenseForm.receiptNo || undefined,
        date: expenseForm.date,
      });
      toast.success('Expense recorded');
      setShowExpense(false);
      setExpenseForm({
        amount: '',
        description: '',
        receiptNo: '',
        date: new Date().toISOString().split('T')[0],
      });
      fetchFund();
      fetchTransactions();
    } catch (err: any) {
      toast.error(errorMessage(err, { action: 'record expense' }));
    } finally {
      setSaving(false);
    }
  };

  const handleReplenish = () => {
    setShowReplenishDialog(true);
  };

  const confirmReplenish = async () => {
    try {
      setReplenishing(true);
      const result = await pettyCashService.replenish(id!);
      if ((result.ledgerPending ?? 0) > 0) {
        // Replenished, but some expenses are still waiting to be posted to the accounts.
        toast.warning(
          result.message ||
            `Replenished. ${result.ledgerPending} expense(s) could not be posted to the accounts yet and will be retried at the next replenishment.`
        );
      } else {
        toast.success(result.message || 'Petty cash replenished');
      }
      setShowReplenishDialog(false);
      fetchFund();
      fetchTransactions();
    } catch (err: any) {
      toast.error(errorMessage(err, { action: 'replenish petty cash' }));
    } finally {
      setReplenishing(false);
    }
  };

  if (loading) {
    return <PageSkeleton variant="section" />;
  }

  if (!fund) {
    return (
      <div className="text-center py-10">
        <p className="text-gray-500">Petty cash fund not found</p>
        <Button onClick={() => navigate('/accounting/petty-cash')} className="mt-4">
          Back to List
        </Button>
      </div>
    );
  }

  const spent = fund.floatAmount - fund.currentBalance;
  const instituteName = typeof fund.instituteId === 'object' ? fund.instituteId?.name : '';

  const typeStyles: Record<string, string> = {
    float: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
    expense: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
    replenishment: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={toTitleCase(fund.custodianName)}
        description={`${toTitleCase(instituteName)} — Petty Cash Fund`}
        breadcrumbs={[{ label: 'Petty Cash', path: '/petty-cash' }]}
      />

      {/* Fund Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard title="Float Amount" value={<>₹{fund.floatAmount.toLocaleString()}</>} />
        <StatCard
          title="Current Balance"
          value={<>₹{fund.currentBalance.toLocaleString()}</>}
          tone={fund.currentBalance < fund.floatAmount * 0.2 ? 'destructive' : 'success'}
        />
        <StatCard title="Spent" value={<>₹{spent.toLocaleString()}</>} tone="warning" />
        <StatCard
          title="Status"
          value={<span className="capitalize">{fund.status}</span>}
          tone={fund.status === 'active' ? 'success' : 'default'}
        />
      </div>

      {/* Actions */}
      {fund.status === 'active' && (
        <div className="flex items-center gap-2">
          <Button onClick={() => setShowExpense(true)} icon={<FiPlus />} collapseLabel>
            Record Expense
          </Button>
          <Button
            variant="outline"
            onClick={handleReplenish}
            disabled={replenishing || spent <= 0}
            icon={<FiRefreshCw />}
            collapseLabel
            title="Replenish the fund"
          >
            {replenishing ? 'Replenishing...' : `Replenish (₹${spent.toLocaleString()})`}
          </Button>
        </div>
      )}

      {/* Expense Form */}
      {showExpense && (
        <Card>
          <h3 className="text-sm font-semibold mb-3">Record Expense</h3>
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-full sm:w-32">
              <Input
                label="Amount (₹)"
                type="number"
                value={expenseForm.amount}
                onChange={(e) => setExpenseForm((f) => ({ ...f, amount: e.target.value }))}
              />
            </div>
            <div className="w-full sm:w-64">
              <Input
                label="Description"
                value={expenseForm.description}
                onChange={(e) => setExpenseForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
            <div className="w-full sm:w-36">
              <Input
                label="Receipt No"
                value={expenseForm.receiptNo}
                onChange={(e) => setExpenseForm((f) => ({ ...f, receiptNo: e.target.value }))}
              />
            </div>
            <div className="w-full sm:w-40">
              <Input
                label="Date"
                type="date"
                value={expenseForm.date}
                onChange={(e) => setExpenseForm((f) => ({ ...f, date: e.target.value }))}
              />
            </div>
            <Button onClick={handleRecordExpense} disabled={saving}>
              {saving ? 'Saving...' : 'Save'}
            </Button>
            <Button variant="outline" onClick={() => setShowExpense(false)}>
              Cancel
            </Button>
          </div>
          {fund.currentBalance > 0 && (
            <p className="mt-2 text-xs text-gray-500">Available: ₹{fund.currentBalance.toLocaleString()}</p>
          )}
        </Card>
      )}

      {/* Transactions */}
      <Card>
        <h3 className="text-lg font-semibold mb-3 text-foreground">Transactions</h3>
        {transactions.length === 0 ? (
          <p className="text-center py-8 text-gray-500">No transactions yet</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-full divide-y divide-border">
              <thead className="bg-muted">
                <tr>
                  <th className="px-4 py-3 text-left text-label font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Date
                  </th>
                  <th className="px-4 py-3 text-left text-label font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Type
                  </th>
                  <th className="px-4 py-3 text-left text-label font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Description
                  </th>
                  <th className="px-4 py-3 text-left text-label font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Voucher
                  </th>
                  <th className="px-4 py-3 text-left text-label font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Receipt
                  </th>
                  <th className="px-4 py-3 text-right text-label font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-gray-900 divide-y divide-border">
                {transactions.map((txn) => (
                  <tr key={txn.id} className="hover:bg-gray-50 dark:hover:bg-gray-800">
                    <td className="px-4 py-3 text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">
                      {new Date(txn.date).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      <span
                        className={`px-2 py-0.5 text-xs font-medium rounded-full ${typeStyles[txn.type] || ''}`}
                      >
                        {txn.type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-900 dark:text-gray-100">{txn.description}</td>
                    <td className="px-4 py-3 font-mono text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">
                      {txn.voucherNo || '-'}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">
                      {txn.receiptNo || '-'}
                    </td>
                    <td
                      className={`px-4 py-3 text-sm text-right font-medium ${
                        txn.type === 'expense'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-green-600 dark:text-green-400'
                      }`}
                    >
                      {txn.type === 'expense' ? '-' : '+'}₹{txn.amount.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        isOpen={showReplenishDialog}
        title="Replenish Petty Cash"
        message="This will post all expenses to the accounting ledger and restore the balance to the float amount."
        consequence="All pending expenses will be settled and a new fund cycle will begin."
        confirmLabel="Replenish"
        cancelLabel="Cancel"
        variant="primary"
        isLoading={replenishing}
        onConfirm={confirmReplenish}
        onCancel={() => setShowReplenishDialog(false)}
      />
    </div>
  );
}
